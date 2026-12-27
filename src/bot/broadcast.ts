import { GrammyError, InlineKeyboard, type Api, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { isBannedId, isOwnerId } from "@/server/telegram-auth";
import { broadcastAudience, optOutBroadcasts } from "@/server/broadcast";
import { logBotMessage } from "@/server/dialogs";
import { OPT_OUT } from "./broadcast-worker";
import { isNoPrivateChatError } from "./delivery-status";
import { keepMessage } from "./screen";
import { allowSectionArt } from "./section-art";
import { recordBotError } from "./status";

// Owner-only broadcast to every opted-in bot user. The owner runs /broadcast
// (or the «📢 Рассылка» button), sends the message exactly as it should go out,
// confirms, and the bot copies it to each recipient — throttled, skipping the
// people who have blocked it, and leaving «тихий режим» intact (the quiet
// transformer still applies). Flood (429) is retried globally (flood-retry.ts).
//
// Callback data: "bc:new" · "bc:go" · "bc:x".

const WAIT_MS = 10 * 60_000;
// Owners who ran /broadcast and whose next message becomes the content to send.
const awaiting = new Map<number, number>();
// The composed message waiting for confirmation: where to copy it from.
// `text` is the plain text or caption: what an app-only guest finds in the app.
const pending = new Map<number, { chatId: number; messageId: number; text: string }>();
// Only one broadcast runs at a time across the process.
let running = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// ~20 messages a second, comfortably under Telegram's broadcast limits.
const SEND_GAP_MS = 45;

const START_TEXT =
  "<b>📢 Рассылка всем пользователям</b>\n\n" +
  "Пришлите сюда одно сообщение — текст, фото или видео с подписью — так, как оно должно " +
  "уйти людям. Я покажу превью и спрошу подтверждение перед отправкой.\n\n" +
  "Уйдёт всем, кто открывал бота или приложение и не отписался от рассылок. Кто открыл только " +
  "приложение и не нажимал «Старт», найдёт текст в приложении, в чате с менеджером. " +
  "Под сообщением будет кнопка " +
  "«Не присылать рассылки». «Тихий режим» у получателя сохранится. " +
  "Отмена — кнопкой ниже.";

/** Run the send loop detached, so a long broadcast never blocks other updates. */
async function runBroadcast(
  api: Api,
  ownerChatId: number,
  draft: { chatId: number; messageId: number; text: string },
  audience: number[],
): Promise<void> {
  let ok = 0;
  let inApp = 0;
  let blocked = 0;
  let failed = 0;
  let done = 0;
  const status = await api
    .sendMessage(ownerChatId, `📣 Отправка… 0 / ${audience.length}`, keepMessage())
    .catch(() => null);
  const tick = async () => {
    if (!status) return;
    await api
      .editMessageText(
        status.chat.id,
        status.message_id,
        `📣 Отправка… ${done} / ${audience.length}\n✅ ${ok} · 📲 ${inApp} · 🚫 ${blocked} · ⚠️ ${failed}`,
      )
      .catch(() => {});
  };
  try {
    for (const id of audience) {
      try {
        await api.copyMessage(id, draft.chatId, draft.messageId, {
          reply_markup: new InlineKeyboard().text("🔕 Не присылать рассылки", OPT_OUT),
        });
        ok++;
      } catch (e) {
        if (draft.text && isNoPrivateChatError(e)) {
          // Opened only the Mini App: the text waits in their in-app chat.
          await logBotMessage(id, draft.text, false);
          inApp++;
          done++;
          if (done % 25 === 0) await tick();
          await sleep(SEND_GAP_MS);
          continue;
        }
        const blockedUser =
          e instanceof GrammyError &&
          (e.error_code === 403 || /blocked|deactivated|chat not found/i.test(e.description));
        if (blockedUser) {
          blocked++;
          // Per-bot deliveryStatus records the exact Telegram result.
        } else {
          failed++;
          if (failed <= 3) recordBotError(e);
        }
      }
      done++;
      if (done % 25 === 0) await tick();
      await sleep(SEND_GAP_MS);
    }
  } finally {
    running = false;
  }
  await tick();
  await api
    .sendMessage(
      ownerChatId,
      `✅ Рассылка завершена.\n\nДоставлено: <b>${ok}</b>\n` +
        (inApp ? `В приложение (не нажимали «Старт»): <b>${inApp}</b>\n` : "") +
        `Заблокировали бота: ${blocked}\n` +
        `Ошибок: ${failed}\nВсего получателей: ${audience.length}`,
      { parse_mode: "HTML", ...keepMessage() },
    )
    .catch(() => {});
}

export function registerBroadcast(bot: Bot): void {
  // «Не присылать рассылки» under any broadcast: the person leaves the
  // audience for good; answers to their own requests still arrive.
  bot.callbackQuery(OPT_OUT, async (ctx) => {
    await optOutBroadcasts(ctx.from.id).catch((e) => recordBotError(e));
    await ctx.answerCallbackQuery({
      text: "Больше не пришлём рассылки. Ответы по вашим заявкам будут приходить как обычно.",
      show_alert: true,
    });
    await ctx.editMessageReplyMarkup().catch(() => {});
  });

  const ask = async (ctx: Context) => {
    if (!ctx.from || !isOwnerId(ctx.from.id)) return;
    if (!dbAvailable())
      return void (await ctx.reply("База недоступна — рассылка временно недоступна."));
    awaiting.set(ctx.from.id, Date.now() + WAIT_MS);
    pending.delete(ctx.from.id);
    await ctx.reply(START_TEXT, {
      parse_mode: "HTML",
      ...allowSectionArt(keepMessage()),
      reply_markup: new InlineKeyboard().text("✖ Отмена", "bc:x"),
    });
  };

  bot.command("broadcast", async (ctx, next) => {
    if (!ctx.from || !isOwnerId(ctx.from.id) || ctx.chat?.type !== "private") return next();
    await ask(ctx);
  });

  bot.callbackQuery("bc:new", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ask(ctx);
  });

  bot.callbackQuery("bc:x", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from) {
      awaiting.delete(ctx.from.id);
      pending.delete(ctx.from.id);
    }
    await ctx.editMessageReplyMarkup().catch(() => {});
    await ctx.reply("Рассылка отменена.", keepMessage());
  });

  // Capture the owner's composed message while awaiting one.
  bot.on("message", async (ctx, next) => {
    const uid = ctx.from?.id;
    if (!uid || !awaiting.has(uid) || ctx.chat.type !== "private") return next();
    if ((awaiting.get(uid) ?? 0) < Date.now()) {
      awaiting.delete(uid);
      return next();
    }
    // A command (e.g. /start) cancels the compose instead of being broadcast.
    if (ctx.message.text?.startsWith("/")) {
      awaiting.delete(uid);
      return next();
    }
    awaiting.delete(uid);
    pending.set(uid, {
      chatId: ctx.chat.id,
      messageId: ctx.message.message_id,
      text: ctx.message.text ?? ctx.message.caption ?? "",
    });
    const n = (await broadcastAudience().catch(() => [])).filter((id) => !isBannedId(id)).length;
    if (!n)
      return void (await ctx.reply(
        "Пока некому отправлять: нет пользователей, которые могут получить рассылку.",
        keepMessage(),
      ));
    await ctx.reply(
      `Готово к отправке. Получателей: <b>${n}</b>.\n\nОтправить это сообщение всем?`,
      {
        parse_mode: "HTML",
        ...keepMessage(),
        reply_markup: new InlineKeyboard()
          .text(`📣 Отправить (${n})`, "bc:go")
          .row()
          .text("✖ Отмена", "bc:x"),
      },
    );
  });

  bot.callbackQuery("bc:go", async (ctx) => {
    const uid = ctx.from?.id;
    if (!uid || !isOwnerId(uid))
      return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const draft = pending.get(uid);
    if (!draft)
      return void (await ctx.answerCallbackQuery({
        text: "Сообщение не найдено — начните заново через /broadcast.",
        show_alert: true,
      }));
    if (running)
      return void (await ctx.answerCallbackQuery({ text: "Рассылка уже идёт.", show_alert: true }));
    await ctx.answerCallbackQuery({ text: "Запускаю…" });
    await ctx.editMessageReplyMarkup().catch(() => {});
    pending.delete(uid);
    const audience = (await broadcastAudience().catch(() => [])).filter((id) => !isBannedId(id));
    if (!audience.length) return void (await ctx.reply("Нет получателей.", keepMessage()));
    running = true;
    // Detached: the loop may run for minutes and must not block other updates.
    void runBroadcast(ctx.api, ctx.chat!.id, draft, audience).catch((e) => {
      running = false;
      recordBotError(e);
    });
  });
}
