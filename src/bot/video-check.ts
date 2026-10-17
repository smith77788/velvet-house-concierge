import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import { adminIdsWith } from "@/server/telegram-auth";
import { actorName } from "@/server/crm";
import { managedProfiles } from "@/server/studio";
import {
  VIDEO_CODE_MINUTES,
  awaitingVideoCheck,
  getVideoCheck,
  reviewVideoCheck,
  startVideoCheck,
  submitVideoCheck,
} from "@/server/video-check";
import { recordBotError } from "./status";

// Video verification in the bot (see src/server/video-check.ts):
//   /videocheck or t.me/<bot>?start=vc_<profile> → the code of the day;
//   the next video or round video note from that person → the managers, with
//   "approve / reject" buttons; the decision comes back to the model.

const START = /^vc_([0-9a-f-]{36})$/i;

function codeText(name: string, code: string): string {
  return [
    `🎥 <b>Видеопроверка анкеты «${esc(name)}»</b>`,
    "",
    `Код: <b>${code}</b>`,
    "",
    "Запишите кружок или короткое видео (5–15 секунд): лицо в кадре, назовите код вслух или " +
      "покажите его на листке. Отправьте сюда в течение " +
      `${VIDEO_CODE_MINUTES} минут. Видео увидят только менеджеры, на анкете его не будет: ` +
      "гости увидят лишь отметку «Видеопроверка» с датой.",
  ].join("\n");
}

async function begin(ctx: Context, profileId: string): Promise<void> {
  const userId = ctx.from!.id;
  const profiles = await managedProfiles(userId);
  const profile = profiles.find((p) => p.id === profileId);
  if (!profile) {
    await ctx.reply("Видеопроверка доступна только модели или представителю этой анкеты.");
    return;
  }
  const code = await startVideoCheck(userId, profile.id);
  await ctx.reply(codeText(profile.name, code), { parse_mode: "HTML" });
}

export function registerVideoCheck(bot: Bot): void {
  bot.command("start", async (ctx, next) => {
    const m = START.exec(String(ctx.match ?? ""));
    if (!m || !ctx.from) return next();
    if (!dbAvailable()) return void (await ctx.reply("Видеопроверка временно недоступна."));
    await begin(ctx, m[1]);
  });

  bot.command("videocheck", async (ctx) => {
    if (!ctx.from) return;
    if (!dbAvailable()) return void (await ctx.reply("Видеопроверка временно недоступна."));
    const profiles = await managedProfiles(ctx.from.id);
    if (!profiles.length) {
      await ctx.reply(
        "Видеопроверка доступна модели или представителю анкеты. Попросите менеджера прислать " +
          "ссылку-приглашение для вашей анкеты.",
      );
      return;
    }
    if (profiles.length === 1) return void (await begin(ctx, profiles[0].id));
    const kb = new InlineKeyboard();
    for (const p of profiles) kb.text(p.name, `vc:go:${p.id}`).row();
    await ctx.reply("Для какой анкеты пройти видеопроверку?", { reply_markup: kb });
  });

  bot.callbackQuery(/^vc:go:([0-9a-f-]{36})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await begin(ctx, (ctx.match as RegExpMatchArray)[1]);
  });

  // The recorded video: only taken while the person has a code waiting.
  bot.on(["message:video", "message:video_note"], async (ctx, next) => {
    if (!dbAvailable() || ctx.chat.type !== "private") return next();
    const check = await awaitingVideoCheck(ctx.from.id).catch(() => null);
    if (!check) return next();
    const msg = ctx.message;
    const kind = msg.video_note ? "video_note" : "video";
    const fileId = msg.video_note?.file_id ?? msg.video?.file_id;
    if (!fileId) return next();
    if ((msg.video?.duration ?? msg.video_note?.duration ?? 0) > 120) {
      await ctx.reply("Видео слишком длинное: нужно 5–15 секунд. Запишите ещё раз, код тот же.");
      return;
    }
    const sent = await submitVideoCheck(check.id, fileId, kind);
    if (!sent) return next();
    await ctx.reply(
      "✓ Видео получено. Менеджер сравнит его с фото анкеты и ответит здесь, обычно в течение дня.",
    );
    const who = ctx.from.username ? `@${esc(ctx.from.username)}` : esc(ctx.from.first_name);
    const caption =
      `🎥 Видеопроверка анкеты «${esc(sent.profileName)}»\n` +
      `Код: <b>${sent.code}</b> · прислал ${who} (<code>${ctx.from.id}</code>)\n` +
      "Сравните лицо с фото анкеты и проверьте код.";
    const kb = new InlineKeyboard()
      .text("✅ Подтвердить", `vc:ok:${sent.id}`)
      .text("✖ Отклонить", `vc:no:${sent.id}`);
    for (const admin of adminIdsWith("moderation")) {
      try {
        if (kind === "video_note") {
          await ctx.api.sendVideoNote(admin, fileId);
          await ctx.api.sendMessage(admin, caption, { parse_mode: "HTML", reply_markup: kb });
        } else {
          await ctx.api.sendVideo(admin, fileId, {
            caption,
            parse_mode: "HTML",
            reply_markup: kb,
          });
        }
      } catch (e) {
        console.warn("[video-check] not delivered to a manager:", (e as Error).message);
      }
    }
  });

  bot.callbackQuery(/^vc:(ok|no):([0-9a-f-]{36})$/, async (ctx) => {
    const [, action, id] = ctx.match as RegExpMatchArray;
    if (!adminIdsWith("moderation").includes(ctx.from.id)) {
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    }
    const approve = action === "ok";
    const by = actorName(ctx.from);
    const done = await reviewVideoCheck(id, approve, by);
    if (!done) {
      const cur = await getVideoCheck(id);
      return ctx.answerCallbackQuery({
        text: cur
          ? `Уже решено: ${cur.status === "approved" ? "подтверждено" : "отклонено"}`
          : "Не найдено",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery({ text: approve ? "Подтверждено" : "Отклонено" });
    const outcome = `\n\n${approve ? "✅ Подтверждено" : "✖ Отклонено"} · ${esc(by)}`;
    const m = ctx.callbackQuery.message;
    const base = m && "caption" in m && m.caption ? m.caption : m && "text" in m ? m.text : "";
    const edit =
      m && "caption" in m && m.caption !== undefined ? "editMessageCaption" : "editMessageText";
    await (
      edit === "editMessageCaption"
        ? ctx.editMessageCaption({ caption: esc(base ?? "") + outcome, parse_mode: "HTML" })
        : ctx.editMessageText(esc(base ?? "") + outcome, { parse_mode: "HTML" })
    ).catch(() => {});
    try {
      await ctx.api.sendMessage(
        done.tgUserId,
        approve
          ? `✅ Видеопроверка анкеты «${esc(done.profileName)}» пройдена. На анкете появилась ` +
              "отметка с сегодняшней датой. Повторяйте раз в месяц, чтобы она оставалась свежей: /videocheck"
          : `Видеопроверка анкеты «${esc(done.profileName)}» не прошла: лицо или код не удалось ` +
              "сверить. Попробуйте ещё раз при хорошем свете: /videocheck",
        { parse_mode: "HTML" },
      );
    } catch (e) {
      recordBotError(e);
    }
  });
}
