/* eslint-disable @typescript-eslint/no-explicit-any */
import { InlineKeyboard, type Bot } from "grammy";
import { adminIdsWith } from "@/server/telegram-auth";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import {
  ackedRecently,
  allowDirect,
  clientBrief,
  clientForRelay,
  logBotMessage,
  rememberRelay,
  storeIncoming,
  storeMessage,
} from "@/server/dialogs";
import { markRead } from "@/server/dialogs";
import { takeDueTasks, type DueTask } from "@/server/crm";
import { reportError } from "@/server/alerts";
import { asSendError, retryInBackground, SendError } from "@/server/send-retry";
import {
  BoundedAsyncQueue,
  QueueClosedError,
  QueueFullError,
  type QueueMetrics,
  withTimeout,
} from "./relay-queue";
import {
  createDateTasks,
  createRevisitTasks,
  isOffHours,
  loadCrmSettings,
  managerName,
  offHoursText,
  recentMessages,
  takeOverdueConversations,
  touchAdmin,
  unreadInbox,
} from "@/server/crm-plus";

// Client ⇄ manager conversation through the bot. A guest writes to the bot,
// every admin gets the message with a header saying who it is from, and an
// admin answers simply by replying to it: the bot copies the answer to the
// guest. Nobody is handed a personal contact until a manager taps "Allow a
// private chat". Everything is stored in the dialog archive (see dialogs.ts).

type RelayOptions = { isAdmin: (id?: number) => boolean; webAppUrl: string };

/** Text, media kind and file id of a message (for the archive). */
export function describeMessage(m: any): {
  text: string;
  media: string | null;
  fileId: string | null;
} {
  const text = m.text ?? m.caption ?? "";
  if (m.photo?.length) return { text, media: "фото", fileId: m.photo[m.photo.length - 1].file_id };
  if (m.video) return { text, media: "видео", fileId: m.video.file_id };
  if (m.voice) return { text, media: "голосовое", fileId: m.voice.file_id };
  if (m.video_note) return { text, media: "видеосообщение", fileId: m.video_note.file_id };
  if (m.audio) return { text, media: "аудио", fileId: m.audio.file_id };
  if (m.document)
    return { text, media: `файл ${m.document.file_name ?? ""}`.trim(), fileId: m.document.file_id };
  if (m.sticker) return { text: m.sticker.emoji ?? "", media: "стикер", fileId: m.sticker.file_id };
  if (m.animation) return { text, media: "GIF", fileId: m.animation.file_id };
  if (m.location)
    return {
      text: `${m.location.latitude}, ${m.location.longitude}`,
      media: "геопозиция",
      fileId: null,
    };
  if (m.contact)
    return {
      text: [m.contact.first_name, m.contact.last_name, m.contact.phone_number]
        .filter(Boolean)
        .join(" "),
      media: "контакт",
      fileId: null,
    };
  return { text, media: text ? null : "сообщение", fileId: null };
}

const ACK = {
  ru: "✦ Сообщение передано консьержу. Ответ придёт сюда, в этот чат.",
  en: "✦ Your message has been passed to the concierge. The reply will arrive here, in this chat.",
  ar: "✦ تم تسليم رسالتك إلى الكونسيرج. سيصلك الرد هنا، في هذه المحادثة.",
};

/** The automatic "message received" reply in the guest's language. */
export function ackText(languageCode?: string): string {
  const l = (languageCode || "ru").toLowerCase();
  if (l.startsWith("ru")) return ACK.ru;
  return l.startsWith("ar") ? ACK.ar : ACK.en;
}

/** Telegram's limit for one text message (after entity parsing). */
const MAX_TEXT = 4096;

const TELEGRAM_CALL_TIMEOUT_MS = 4_000;
const PROGRESS_TIMEOUT_MS = 900;
const relayWork = new BoundedAsyncQueue(4, 256, "relay-work");
const relayDelivery = new BoundedAsyncQueue(8, 512, "relay-delivery");
let lastMetricsLogAt = 0;

export type RelayMetrics = {
  capturedAt: string;
  work: QueueMetrics;
  delivery: QueueMetrics;
};

/** Structured snapshots are intentionally log-only; they do not enter the analytics dashboard. */
export function getRelayMetrics(): RelayMetrics {
  return {
    capturedAt: new Date().toISOString(),
    work: relayWork.metrics,
    delivery: relayDelivery.metrics,
  };
}

function logRelayMetrics(reason: string, force = false): void {
  const now = Date.now();
  if (!force && now - lastMetricsLogAt < 30_000) return;
  lastMetricsLogAt = now;
  console.log("[relay.metrics]", JSON.stringify({ reason, ...getRelayMetrics() }));
}

const PROGRESS = {
  ru: "⌛ Сообщение принято. Передаю консьержу…",
  en: "⌛ Message received. Connecting you to the concierge…",
  ar: "⌛ تم استلام رسالتك. جارٍ توصيلك بالكونسيرج…",
} as const;

function progressText(languageCode?: string): string {
  const l = (languageCode || "ru").toLowerCase();
  return l.startsWith("ru") ? PROGRESS.ru : l.startsWith("ar") ? PROGRESS.ar : PROGRESS.en;
}

type ApiTask = () => Promise<void>;

/**
 * Queue a Telegram side effect. A transient API failure is retried by the
 * existing bounded retry scheduler, while the update handler stays free to
 * acknowledge new Telegram updates immediately.
 */
function enqueueDelivery(label: string, task: ApiTask): void {
  const run = (): Promise<void> =>
    relayDelivery.enqueue(task).catch((error) => {
      if (error instanceof QueueClosedError) {
        logRelayMetrics("delivery-closed", true);
        throw error;
      }
      const firstError = asSendError(error);
      const scheduled = retryInBackground(run, firstError, (last) =>
        console.error(`[relay] ${label} delivery abandoned:`, last),
      );
      if (!scheduled) throw firstError;
    });
  logRelayMetrics("delivery-enqueue");
  void run().catch((error) => console.error(`[relay] ${label} delivery failed:`, error));
}

/** Stop accepting relay work, then drain accepted work before DB shutdown. */
export async function closeRelayQueues(timeoutMs = 8_000): Promise<void> {
  logRelayMetrics("shutdown-start", true);
  const deadline = Date.now() + timeoutMs;
  await relayWork.close({ timeoutMs });
  await relayDelivery.close({ timeoutMs: Math.max(0, deadline - Date.now()) });
  logRelayMetrics("shutdown-complete", true);
}

async function sendProgress(ctx: any, languageCode?: string): Promise<any | null> {
  try {
    return await withTimeout(
      ctx.reply(progressText(languageCode), { disable_web_page_preview: true }),
      PROGRESS_TIMEOUT_MS,
      "progress reply",
    );
  } catch (error) {
    console.warn("[relay] progress reply failed:", (error as Error).message);
    return null;
  }
}

function editProgress(ctx: any, message: any, text: string): void {
  if (!message?.message_id || !ctx.chat?.id) return;
  enqueueDelivery("progress update", async () => {
    await withTimeout(
      ctx.api.editMessageText(ctx.chat.id, message.message_id, text),
      TELEGRAM_CALL_TIMEOUT_MS,
      "progress update",
    );
  });
}

/**
 * The last messages of a conversation for the admin's inbox card, oldest
 * first, dropping the oldest ones until the whole card fits in one message.
 */
export function fitConversation(parts: string[], budget: number): string {
  const kept = [...parts];
  while (kept.length > 1 && kept.join("\n\n").length > budget) kept.shift();
  return kept.join("\n\n");
}

function adminKeyboard(clientId: string, webAppUrl: string, directAllowed: boolean) {
  const kb = new InlineKeyboard();
  if (webAppUrl) kb.webApp("Карточка клиента", `${webAppUrl}/admin?client=${clientId}`);
  if (!directAllowed) kb.text("Разрешить личный диалог", `dlg:allow:${clientId}`);
  return kb.inline_keyboard.length ? kb : undefined;
}

export function registerRelay(bot: Bot, opts: RelayOptions): void {
  // Admin answers a relayed message by replying to it.
  bot.on("message", async (ctx: any, next) => {
    const from = ctx.from;
    const replyTo = ctx.message?.reply_to_message;
    if (!opts.isAdmin(from?.id) || ctx.chat?.type !== "private" || !replyTo || !dbAvailable())
      return next();
    const client = await clientForRelay(ctx.chat.id, replyTo.message_id);
    if (!client) return next();
    if (!client.tg_user_id) {
      await ctx.reply("У этого клиента нет Telegram — ответить через бота нельзя.");
      return;
    }
    const who = from.username ? `@${from.username}` : from.first_name || "менеджер";
    const info = describeMessage(ctx.message);
    let ok = true;
    let sentId: number | null = null;
    try {
      const sent = await withTimeout<any>(
        ctx.api.copyMessage(Number(client.tg_user_id), ctx.chat.id, ctx.message.message_id),
        TELEGRAM_CALL_TIMEOUT_MS,
        "manager reply",
      );
      sentId = sent.message_id;
    } catch (e) {
      ok = false;
      console.warn("[relay] reply to client failed:", (e as Error).message);
    }
    await storeMessage({
      clientId: client.id,
      direction: "out",
      text: info.text,
      media: info.media,
      fileId: info.fileId,
      tgMessageId: sentId,
      author: who,
      delivered: ok,
    });
    if (ok) {
      await withTimeout(
        ctx.api.setMessageReaction(ctx.chat.id, ctx.message.message_id, [
          { type: "emoji", emoji: "👍" },
        ]),
        TELEGRAM_CALL_TIMEOUT_MS,
        "reply reaction",
      ).catch(() => ctx.reply("✅ Отправлено клиенту."));
      // Other admins see that someone answered.
      for (const id of adminIdsWith("leads")) {
        if (id === from.id) continue;
        enqueueDelivery(`manager reply notice ${id}`, async () => {
          await withTimeout(
            ctx.api.sendMessage(
              id,
              `↪️ ${esc(who)} ответил(а) клиенту <b>${esc(client.display_name || "без имени")}</b>:\n${esc(info.text || `[${info.media}]`)}`,
              { parse_mode: "HTML" },
            ),
            TELEGRAM_CALL_TIMEOUT_MS,
            "manager reply notice",
          );
        });
      }
    } else {
      await ctx.reply("⚠️ Не доставлено: клиент остановил бота. Ответ сохранён в карточке.");
    }
  });

  // Guest → managers.
  bot.on("message", async (ctx: any, next) => {
    const m = ctx.message;
    const from = ctx.from;
    if (
      !from ||
      from.is_bot ||
      ctx.chat?.type !== "private" ||
      opts.isAdmin(from.id) ||
      (m.text ?? "").startsWith("/") ||
      m.web_app_data ||
      m.successful_payment ||
      m.refunded_payment ||
      m.forward_origin?.type === "channel"
    )
      return next();
    if (!dbAvailable()) return next();

    const info = describeMessage(m);
    // A short progress message is attempted before any database or manager
    // work. It is bounded so a slow Telegram API cannot hold the update open.
    const progress = await sendProgress(ctx, from.language_code);
    let clientId: string;
    try {
      clientId = await storeIncoming(from, { ...info, messageId: m.message_id });
    } catch (e) {
      console.error("[relay] storing guest message failed:", e);
      if (progress)
        editProgress(
          ctx,
          progress,
          "⚠️ Не удалось принять сообщение. Повторите попытку через минуту.",
        );
      return next();
    }
    const queued = relayWork.enqueue(async () => {
      const brief = await clientBrief(clientId);
      const name = brief?.display_name || from.first_name || "гость";
      const manager = await managerName(brief?.manager_id ?? null).catch(() => null);
      const header =
        `💬 <b>${esc(name)}</b>` +
        (from.username ? ` @${esc(from.username)}` : "") +
        ` · <code>${from.id}</code>` +
        (brief?.leads ? ` · заявок: ${brief.leads}` : "") +
        (manager ? `\n👤 Ответственный: ${esc(manager)}` : "") +
        "\n<i>Ответьте на это сообщение (Reply), чтобы написать клиенту.</i>";
      const kb = adminKeyboard(clientId, opts.webAppUrl, !!brief?.direct_allowed_at);

      // Each manager gets an independent bounded delivery. One slow or
      // blocked account no longer delays other managers or the guest ACK.
      for (const adminId of adminIdsWith("leads")) {
        const inline = m.text ? `${header}\n\n${esc(m.text)}` : "";
        let headId: number | null = null;
        let copyId: number | null = null;
        enqueueDelivery(`guest relay ${adminId}`, async () => {
          if (m.text && inline.length <= MAX_TEXT) {
            if (!headId) {
              const sent = await withTimeout<any>(
                ctx.api.sendMessage(adminId, inline, { parse_mode: "HTML", reply_markup: kb }),
                TELEGRAM_CALL_TIMEOUT_MS,
                "manager relay",
              );
              headId = sent.message_id;
            }
            await withTimeout(
              rememberRelay(adminId, headId!, clientId),
              TELEGRAM_CALL_TIMEOUT_MS,
              "relay archive",
            );
            return;
          }
          if (!headId) {
            const head = await withTimeout<any>(
              ctx.api.sendMessage(adminId, header, { parse_mode: "HTML", reply_markup: kb }),
              TELEGRAM_CALL_TIMEOUT_MS,
              "manager relay header",
            );
            headId = head.message_id;
          }
          await withTimeout(
            rememberRelay(adminId, headId!, clientId),
            TELEGRAM_CALL_TIMEOUT_MS,
            "relay header archive",
          );
          if (!copyId) {
            const copy = await withTimeout<any>(
              ctx.api.copyMessage(adminId, ctx.chat.id, m.message_id),
              TELEGRAM_CALL_TIMEOUT_MS,
              "manager relay media",
            );
            copyId = copy.message_id;
          }
          await withTimeout(
            rememberRelay(adminId, copyId!, clientId),
            TELEGRAM_CALL_TIMEOUT_MS,
            "relay media archive",
          );
        });
      }

      const shouldAck = !(await ackedRecently(clientId));
      const settings = await loadCrmSettings();
      const text = isOffHours(settings.hours, settings.tzOffset)
        ? offHoursText(settings, from.language_code)
        : ackText(from.language_code);
      enqueueDelivery("guest acknowledgement", async () => {
        let edited = false;
        if (progress?.message_id) {
          try {
            await withTimeout(
              ctx.api.editMessageText(ctx.chat.id, progress.message_id, text),
              TELEGRAM_CALL_TIMEOUT_MS,
              "guest acknowledgement edit",
            );
            edited = true;
          } catch {
            // Fall back to a fresh reply when Telegram rejects an edit.
          }
        }
        if (!edited)
          await withTimeout(ctx.reply(text), TELEGRAM_CALL_TIMEOUT_MS, "guest acknowledgement");
        if (shouldAck) await logBotMessage(from.id, text);
      });
    });
    logRelayMetrics("work-enqueue");
    void queued.catch((error) => {
      if (error instanceof QueueFullError) {
        logRelayMetrics("work-backpressure", true);
        editProgress(
          ctx,
          progress,
          "⌛ Сообщение сохранено. Консьерж увидит его в ближайшее время.",
        );
        return;
      }
      if (error instanceof QueueClosedError) {
        logRelayMetrics("work-closed", true);
        editProgress(
          ctx,
          progress,
          "⌛ Сообщение сохранено. Консьерж увидит его в ближайшее время.",
        );
        return;
      }
      console.error("[relay] guest work failed:", error);
      editProgress(
        ctx,
        progress,
        "⚠️ Сообщение сохранено, но обработка задерживается. Консьерж увидит его в inbox.",
      );
    });
  });

  // /inbox: unanswered conversations right in the bot.
  bot.command("inbox", async (ctx: any) => {
    if (!opts.isAdmin(ctx.from?.id) || !dbAvailable()) return;
    void touchAdmin(ctx.from);
    const rows = await unreadInbox(10);
    if (!rows.length) {
      await ctx.reply("✨ Все сообщения прочитаны — никто не ждёт ответа.");
      return;
    }
    const kb = new InlineKeyboard();
    const lines = rows.map((r, i) => {
      const name = r.display_name || (r.tg_username ? `@${r.tg_username}` : "без имени");
      kb.text(`${i + 1}. ${name.slice(0, 24)} (${r.unread})`, `inbox:show:${r.client_id}`).row();
      return `${i + 1}. <b>${esc(name)}</b> · ${r.unread} · ${ago(r.last_at)}\n<i>${esc(r.last_text.slice(0, 90) || "[медиа]")}</i>`;
    });
    await ctx.reply(`📥 <b>Ждут ответа</b>\n\n${lines.join("\n\n")}`, {
      parse_mode: "HTML",
      reply_markup: kb,
    });
  });

  bot.callbackQuery(/^inbox:(show|read):([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!opts.isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, action, clientId] = ctx.match;
    if (action === "read") {
      await markRead(clientId);
      await ctx.answerCallbackQuery({ text: "Отмечено прочитанным." });
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
      return;
    }
    const c = await clientBrief(clientId);
    if (!c) return ctx.answerCallbackQuery({ text: "Клиент удалён." });
    const msgs = await recentMessages(clientId, 8);
    // Answer first: a failed reply below must not leave the button spinning.
    await ctx.answerCallbackQuery();
    const head =
      `💬 <b>${esc(c.display_name || "без имени")}</b>` +
      (c.tg_username ? ` @${esc(c.tg_username)}` : "");
    const foot = "<i>Ответьте на это сообщение (Reply), чтобы написать клиенту.</i>";
    const body = fitConversation(
      msgs.map((m) => {
        const who = m.direction === "in" ? "👤" : esc(`↪️ ${m.author ?? ""}`.trim());
        const text = m.text || `[${m.media ?? "сообщение"}]`;
        return `${who} <i>${ago(m.created_at)}</i>\n${esc(text.slice(0, 600))}`;
      }),
      MAX_TEXT - head.length - foot.length - 8,
    );
    const kb =
      adminKeyboard(clientId, opts.webAppUrl, !!c.direct_allowed_at) ?? new InlineKeyboard();
    kb.row().text("✓ Прочитано", `inbox:read:${clientId}`);
    const sent = await ctx.reply(`${head}\n\n${body || "—"}\n\n${foot}`, {
      parse_mode: "HTML",
      reply_markup: kb,
    });
    await rememberRelay(ctx.chat.id, sent.message_id, clientId);
  });

  // A manager lets the guest move to a private chat.
  bot.callbackQuery(/^dlg:allow:([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!opts.isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const clientId = ctx.match[1];
    const c = await clientBrief(clientId);
    if (!c?.tg_user_id) return ctx.answerCallbackQuery({ text: "У клиента нет Telegram." });
    const who = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name || "менеджер";
    const link = ctx.from.username
      ? `https://t.me/${ctx.from.username}`
      : `tg://user?id=${ctx.from.id}`;
    const text =
      `✦ Консьерж ${ctx.from.first_name ?? ""} готов продолжить с вами в личном чате: ${link}`.replace(
        /\s+:/,
        ":",
      );
    try {
      await ctx.api.sendMessage(Number(c.tg_user_id), text);
      await allowDirect(clientId, who);
      await storeMessage({ clientId, direction: "out", text, author: who });
      await ctx.answerCallbackQuery({ text: "Клиенту отправлена ссылка на личный чат." });
      await ctx
        .editMessageReplyMarkup({
          reply_markup: adminKeyboard(clientId, opts.webAppUrl, true),
        })
        .catch(() => {});
    } catch (e) {
      console.warn("[relay] allow direct failed:", (e as Error).message);
      await ctx.answerCallbackQuery({ text: "Не удалось написать клиенту (остановил бота?)." });
    }
  });
}

/** "5 мин назад", "3 ч назад", "12.10". */
export function ago(at: string | Date, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - new Date(at).getTime()) / 60_000));
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин назад`;
  if (min < 24 * 60) return `${Math.round(min / 60)} ч назад`;
  return new Date(at).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}

/** Keep a malformed admin list from producing duplicate Telegram messages. */
export function taskReminderRecipients(assigneeId: number | null, admins: number[]): number[] {
  return [...new Set(assigneeId ? [assigneeId] : admins)];
}

export function taskReminderText(
  t: Pick<DueTask, "display_name" | "tg_username" | "text">,
): string {
  const name = t.display_name || (t.tg_username ? `@${t.tg_username}` : "клиент");
  return `⏰ <b>Напоминание</b> · ${esc(name)}\n${esc(t.text)}`;
}

function telegramSendError(error: unknown): SendError {
  if (error instanceof SendError) return error;
  const e = error as {
    message?: unknown;
    error_code?: unknown;
    parameters?: { retry_after?: unknown };
  };
  return new SendError(
    typeof e?.message === "string" ? e.message : "Telegram task reminder failed",
    typeof e?.error_code === "number" ? e.error_code : undefined,
    typeof e?.parameters?.retry_after === "number" ? e.parameters.retry_after : undefined,
  );
}

let reminderTimer: ReturnType<typeof setInterval> | undefined;
let lastSweep = 0;

/**
 * Every minute: alert about guests left without an answer and remind managers
 * about tasks whose time has come. Every hour: create "time to get in touch"
 * and important-date tasks.
 */
export function startTaskReminders(bot: Bot, webAppUrl: string): void {
  if (reminderTimer || !dbAvailable()) return;
  const card = (clientId: string) =>
    webAppUrl
      ? new InlineKeyboard()
          .webApp("Карточка клиента", `${webAppUrl}/admin?client=${clientId}`)
          .text("✓ Прочитано", `inbox:read:${clientId}`)
      : undefined;
  const tick = async () => {
    try {
      const settings = await loadCrmSettings();
      // Out of working hours nobody is expected to answer within minutes.
      if (!isOffHours(settings.hours, settings.tzOffset)) {
        for (const c of await takeOverdueConversations(settings.slaMinutes)) {
          const to = c.manager_id ? [Number(c.manager_id)] : adminIdsWith("leads");
          const name = c.display_name || (c.tg_username ? `@${c.tg_username}` : "клиент");
          const text =
            `🔴 <b>Клиент ждёт ответа</b> · ${esc(name)} · ${ago(c.waiting_since)}\n` +
            `<i>${esc((c.text || "[медиа]").slice(0, 200))}</i>`;
          for (const id of to)
            await bot.api
              .sendMessage(id, text, { parse_mode: "HTML", reply_markup: card(c.client_id) })
              .catch((e) => console.warn("[sla] alert failed:", (e as Error).message));
        }
      }
      if (Date.now() - lastSweep > 3600_000) {
        lastSweep = Date.now();
        await createRevisitTasks(settings.revisitDays);
        await createDateTasks(settings.tzOffset);
      }
    } catch (e) {
      console.error("[crm] sweep failed:", e);
    }
    try {
      for (const t of await takeDueTasks()) {
        const to = taskReminderRecipients(
          t.assignee_id ? Number(t.assignee_id) : null,
          adminIdsWith("leads"),
        );
        const kb = webAppUrl
          ? new InlineKeyboard().webApp(
              "Карточка клиента",
              `${webAppUrl}/admin?client=${t.client_id}`,
            )
          : undefined;
        for (const id of to) {
          const send = async () => {
            await bot.api.sendMessage(id, taskReminderText(t), {
              parse_mode: "HTML",
              reply_markup: kb,
            });
          };
          try {
            await send();
          } catch (e) {
            // takeDueTasks claims before delivery to prevent duplicate sends
            // across instances. Retry transient Telegram failures in-process;
            // permanent failures are surfaced to the existing alert channel.
            retryInBackground(send, telegramSendError(e), (last) => {
              reportError("task-reminder", last);
            });
          }
        }
      }
    } catch (e) {
      console.error("[tasks] reminder sweep failed:", e);
    }
  };
  reminderTimer = setInterval(() => void tick(), 60_000);
  reminderTimer.unref?.();
}
