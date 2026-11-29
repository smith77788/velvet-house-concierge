import { InlineKeyboard, InputFile, type Api, type Bot } from "grammy";
import { channelChatId } from "@/server/channel";
import { claimSetting, dbAvailable, getSettings, setSetting } from "@/server/db";
import { withDistributedJobLock } from "@/server/distributed-job-lock";
import { noteJob } from "@/server/job-health";
import { cancelScheduledPost, schedulePost } from "@/server/scheduled-posts";
import { adminIdsWith, hasPerm } from "@/server/telegram-auth";
import { formatMoscow } from "@/lib/schedule-time";
import {
  RECENT_KEY,
  closeDraft,
  getDraft,
  parseRecent,
  preparationRetryReady,
  recordPreparationFailure,
  pruneDrafts,
  pushRecent,
  saveDraft,
  scheduleApprovedDraft,
  slotClaimKey,
  slotToPrepare,
  updateDraftCaption,
  type Slot,
} from "@/server/ai-staff/autopilot";
import { generateAiPost, nextRubric, rubricById } from "@/server/ai-staff/content";
import { readAiStaffSettings } from "@/server/ai-staff/settings";
import { aiPostPicture, postMarkup } from "./post-pictures";
import { recordBotError } from "./status";
import { transientRetryDelay } from "./scheduled-posts-run";

// The AI employee's content autopilot. Every 5 minutes the leader checks
// whether a publishing time is coming up; if so it writes the post, frames a
// catalogue photo and either schedules it (mode «auto») or sends it to the
// owners for one-tap approval (mode «draft»). See src/server/ai-staff/autopilot.ts.

const TICK_MS = 5 * 60_000;

const hhmm = (d: Date) => formatMoscow(d).replace(/^.*?(\d{1,2}:\d{2}).*$/, "$1");

let botUsername = "";
async function username(api: Api): Promise<string> {
  botUsername ||= (await api.getMe()).username;
  return botUsername;
}

/** One pass: prepare the upcoming slot if there is one. Returns what it did. */
export async function prepareNextSlot(
  api: Api,
  webAppUrl: string,
  now = new Date(),
): Promise<"idle" | "scheduled" | "draft" | "failed"> {
  const settings = await readAiStaffSettings();
  const mode = settings.modes.content;
  if (!settings.enabled || (mode !== "draft" && mode !== "auto") || !settings.postTimes.length)
    return "idle";
  const raw = await getSettings();
  const channel = raw.info_channel?.trim() ?? "";
  if (!channelChatId(channel)) return "idle";
  const admins = adminIdsWith("settings");
  if (!admins.length) return "idle";
  const slot = slotToPrepare(now, settings.postTimes, mode);
  if (!slot) return "idle";
  if (!(await preparationRetryReady(slot, now))) return "idle";
  // One post per slot per day, even across processes and restarts.
  if (!(await claimSetting(slotClaimKey(slot.time), slot.day))) return "idle";

  const failed = async (message: string, retryable: boolean): Promise<"failed"> => {
    const retryAt = await recordPreparationFailure(slot, retryable);
    await notify(
      api,
      admins,
      `⚠️ Автопилот: пост на ${slot.time} пока не подготовлен.\n\n${message}\n\n` +
        (retryAt
          ? `Повторю автоматически не раньше ${formatMoscow(retryAt)}. Всего не больше 3 попыток.`
          : "Этот слот пропущен. Следующие посты — по расписанию; причину смотрите в «ИИ-сотрудник → Последние действия»."),
    );
    return "failed";
  };

  const recent = parseRecent(raw[RECENT_KEY]);
  const rubric = nextRubric(recent.rubrics);
  let res: Awaited<ReturnType<typeof generateAiPost>>;
  try {
    res = await generateAiPost({ rubricId: rubric, avoid: recent.headlines, deps: { settings } });
  } catch (e) {
    recordBotError(e);
    return failed("Не удалось завершить подготовку текста.", true);
  }
  if (!res.ok) return failed(res.message, !!res.retryable);
  let jpg: Buffer | null;
  try {
    jpg = await aiPostPicture(webAppUrl, res.base);
  } catch (e) {
    recordBotError(e);
    return failed("Не удалось подготовить картинку.", true);
  }
  if (!jpg) return failed("Не удалось подготовить картинку.", true);
  await setSetting(RECENT_KEY, JSON.stringify(pushRecent(recent, rubric, res.headline)));
  const buttons = postMarkup(await username(api), res.post).inline_keyboard.map((row) =>
    row.map((b) => ({ text: b.text, url: (b as { url: string }).url })),
  );
  const label = `ИИ · ${rubricById(rubric)?.label ?? rubric}`;

  if (mode === "auto") {
    // Send the preview first: it gives the file_id the publisher reuses.
    let first: number | undefined;
    let fileId = "";
    let retryable = false;
    const attempted = new Set<number>();
    for (const admin of admins) {
      attempted.add(admin);
      try {
        const msg = await api.sendPhoto(admin, new InputFile(jpg, "post.jpg"), {
          caption: res.post.caption,
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: buttons },
        });
        fileId = msg.photo.at(-1)?.file_id ?? "";
        if (!fileId) throw new Error("Telegram returned no photo file_id");
        first = admin;
        break;
      } catch (e) {
        recordBotError(e);
        retryable ||= transientRetryDelay(e) !== null;
      }
    }
    if (first === undefined)
      return failed("Не удалось доставить превью ни одному администратору в Telegram.", retryable);
    const id = await schedulePost(first, {
      channel,
      photoFileId: fileId,
      caption: res.post.caption,
      buttons,
      label,
      publishAt: slot.at,
    });
    const note =
      `🤖 Автопилот: пост выше выйдет в канал ${formatMoscow(slot.at)}.\n` +
      `Если не нравится — отмените.`;
    const kb = new InlineKeyboard().text("✖️ Не публиковать", `ap:x:${id}`);
    await api.sendMessage(first, note, { reply_markup: kb }).catch(() => {});
    for (const a of admins.filter((admin) => !attempted.has(admin))) {
      await api
        .sendPhoto(a, fileId, { caption: res.post.caption, parse_mode: "HTML" })
        .then(() => api.sendMessage(a, note))
        .catch(() => {});
    }
    return "scheduled";
  }

  await sendDraft(api, admins, slot, rubric, res.post.caption, res.headline, buttons, jpg);
  return "draft";
}

async function sendDraft(
  api: Api,
  admins: number[],
  slot: Slot,
  rubric: string,
  caption: string,
  headline: string,
  buttons: { text: string; url: string }[][],
  jpg: Buffer,
): Promise<void> {
  let fileId = "";
  let id = 0;
  for (const a of admins) {
    try {
      const photo = fileId || new InputFile(jpg, "post.jpg");
      const msg = await api.sendPhoto(a, photo, { caption, parse_mode: "HTML" });
      if (!fileId) {
        fileId = msg.photo.at(-1)!.file_id;
        id = await saveDraft({
          slotAt: slot.at,
          rubric,
          photoFileId: fileId,
          caption,
          buttons,
          headline,
        });
      }
      await api.sendMessage(a, `🤖 Черновик поста на ${formatMoscow(slot.at)}. Опубликовать?`, {
        reply_markup: draftKeyboard(id, slot.at),
      });
    } catch (e) {
      recordBotError(e);
    }
  }
}

const draftKeyboard = (id: number, at: Date) =>
  new InlineKeyboard()
    .text(
      at.getTime() > Date.now() ? `✅ Опубликовать в ${hhmm(at)}` : "✅ Опубликовать сейчас",
      `ap:ok:${id}`,
    )
    .row()
    .text("↻ Другой текст", `ap:re:${id}`)
    .text("✖️ Пропустить", `ap:no:${id}`);

async function notify(api: Api, admins: number[], text: string): Promise<void> {
  for (const a of admins) await api.sendMessage(a, text, { parse_mode: "HTML" }).catch(() => {});
}

/** Buttons under the autopilot's messages. */
export function registerAiContent(bot: Bot): void {
  const may = (id?: number) => !!id && hasPerm(id, "settings");

  bot.callbackQuery(/^ap:ok:(\d{1,12})$/, async (ctx) => {
    if (!may(ctx.from?.id)) return void (await ctx.answerCallbackQuery());
    const d = await getDraft(Number(ctx.match[1]));
    if (!d || d.status !== "pending")
      return void (await ctx.answerCallbackQuery({ text: "Черновик уже обработан." }));
    const raw = await getSettings();
    const channel = raw.info_channel?.trim() ?? "";
    if (!channelChatId(channel))
      return void (await ctx.answerCallbackQuery({ text: "Канал не задан.", show_alert: true }));
    let queued;
    try {
      queued = await scheduleApprovedDraft(
        d.id,
        ctx.from.id,
        channel,
        `ИИ · ${rubricById(d.rubric)?.label ?? d.rubric}`,
      );
    } catch (e) {
      recordBotError(e);
      return void (await ctx.answerCallbackQuery({
        text: "Не удалось подтвердить постановку в очередь. Нажмите ещё раз: повторный пост не создастся.",
        show_alert: true,
      }));
    }
    if (!queued) return void (await ctx.answerCallbackQuery({ text: "Черновик уже обработан." }));
    await ctx.answerCallbackQuery({ text: "Готово" });
    await ctx
      .editMessageText(`✅ Пост выйдет ${formatMoscow(queued.publishAt)}. Отложенные: /scheduled`)
      .catch(() => {});
  });

  bot.callbackQuery(/^ap:no:(\d{1,12})$/, async (ctx) => {
    if (!may(ctx.from?.id)) return void (await ctx.answerCallbackQuery());
    const ok = await closeDraft(Number(ctx.match[1]), "skipped").catch(() => false);
    await ctx.answerCallbackQuery({ text: ok ? "Пропущено" : "Черновик уже обработан." });
    if (ok) await ctx.editMessageText("✖️ Этот пост пропущен.").catch(() => {});
  });

  // A new text for the same rubric and photo.
  bot.callbackQuery(/^ap:re:(\d{1,12})$/, async (ctx) => {
    if (!may(ctx.from?.id)) return void (await ctx.answerCallbackQuery());
    const d = await getDraft(Number(ctx.match[1]));
    if (!d || d.status !== "pending")
      return void (await ctx.answerCallbackQuery({ text: "Черновик уже обработан." }));
    await ctx.answerCallbackQuery({ text: "Пишу другой вариант…" });
    const res = await generateAiPost({ rubricId: d.rubric, avoid: d.headline });
    if (!res.ok) return void (await ctx.reply(res.message, { parse_mode: "HTML" }));
    await updateDraftCaption(d.id, res.post.caption, res.headline);
    await ctx.replyWithPhoto(d.photoFileId, { caption: res.post.caption, parse_mode: "HTML" });
    await ctx.reply(`🤖 Новый вариант поста на ${formatMoscow(d.slotAt)}. Опубликовать?`, {
      reply_markup: draftKeyboard(d.id, d.slotAt),
    });
  });

  bot.callbackQuery(/^ap:x:(\d{1,12})$/, async (ctx) => {
    if (!may(ctx.from?.id)) return void (await ctx.answerCallbackQuery());
    const ok = await cancelScheduledPost(ctx.from.id, Number(ctx.match[1])).catch(() => false);
    await ctx.answerCallbackQuery({ text: ok ? "Отменено" : "Пост уже вышел или отменён." });
    if (ok)
      await ctx.editMessageText("✖️ Автопилот: этот пост не будет опубликован.").catch(() => {});
  });
}

let timer: ReturnType<typeof setInterval> | undefined;

/** Start the autopilot ticker. Idempotent; no-op without a DB. */
export function startAiContent(api: Api, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  const tick = () => {
    void withDistributedJobLock("job:ai-content", async () => {
      let failure: unknown;
      await prepareNextSlot(api, webAppUrl).catch((e) => {
        failure = e;
        console.error("[ai-content] pass failed:", e);
      });
      noteJob("ai-content", failure);
    }).catch((e) => {
      noteJob("ai-content", e);
      console.error("[ai-content] pass failed:", e);
    });
  };
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  setTimeout(tick, 60_000).unref?.();
  void pruneDrafts().catch(() => {});
}
