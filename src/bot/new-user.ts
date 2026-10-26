import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { addTask, updateClient } from "@/server/crm";
import { assignManager } from "@/server/crm-plus";
import { clientBrief } from "@/server/dialogs";
import { sendToGuest } from "@/server/guest-message";
import { newBotUserKeyboard } from "@/server/inquiry";
import { storedGuestLang } from "./guest-lang";

/** A short hello from a person, not a sales pitch: the guest only opened the bot. */
export const NEW_USER_HELLO = {
  ru:
    "Здравствуйте! Я менеджер Trump Curves и на связи прямо в этом чате. " +
    "Помогу подобрать анкету и расскажу про доступ. Пишите в любое время, всё конфиденциально.",
  en:
    "Hello! I'm a Trump Curves manager and I'm right here in this chat. " +
    "I can help you choose a profile and explain how access works. Write any time, everything stays private.",
  ar:
    "مرحبًا! أنا مدير في Trump Curves ومتواجد هنا في هذه المحادثة. " +
    "سأساعدك في اختيار الملف وأشرح لك طريقة الوصول. اكتب في أي وقت، كل شيء سري.",
} as const;

const DAY_MS = 24 * 3600_000;

type Options = { canAct: (id?: number) => boolean; webAppUrl: string };

export function registerNewUserActions(bot: Bot, opts: Options): void {
  const whoOf = (from: { username?: string; first_name?: string }) =>
    from.username ? "@" + from.username : from.first_name || "админ";

  /** Adds a line under the alert and keeps its formatting and buttons. */
  const note = async (ctx: Context, line: string) => {
    const msg = ctx.callbackQuery?.message;
    const base = (msg && "text" in msg ? msg.text : "") || "";
    await ctx
      .editMessageText(`${base}\n${line}`, {
        entities: msg && "entities" in msg ? msg.entities : undefined,
        reply_markup: msg && "reply_markup" in msg ? msg.reply_markup : undefined,
      })
      .catch(() => {});
  };
  const alreadyNoted = (ctx: Context, mark: string) => {
    const msg = ctx.callbackQuery?.message;
    return ((msg && "text" in msg ? msg.text : "") || "").includes(mark);
  };

  // Every action re-checks the right: the alert outlives a right taken away.
  bot.callbackQuery(/^nu:/, async (ctx, next) => {
    if (!opts.canAct(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    if (!dbAvailable()) return ctx.answerCallbackQuery({ text: "БД не подключена." });
    await next();
  });

  // Black list: the first tap asks, the second confirms.
  bot.callbackQuery(/^nu:(block|menu):(\d{1,15}):([0-9a-f-]{36})$/, async (ctx) => {
    const [, action, tgId, clientId] = ctx.match as RegExpMatchArray;
    await ctx.answerCallbackQuery();
    const c = await clientBrief(clientId).catch(() => null);
    await ctx
      .editMessageReplyMarkup({
        reply_markup: newBotUserKeyboard(
          Number(tgId),
          clientId,
          opts.webAppUrl,
          c?.tg_username,
          action === "block",
        ),
      })
      .catch(() => {});
  });

  bot.callbackQuery(/^nu:blk:([0-9a-f-]{36})$/, async (ctx) => {
    const clientId = (ctx.match as RegExpMatchArray)[1];
    const who = whoOf(ctx.from);
    try {
      await updateClient(clientId, { status: "blocked" }, who);
    } catch (e) {
      console.warn("[new-user] black list failed:", (e as Error).message);
      return ctx.answerCallbackQuery({ text: "Не удалось: клиент удалён?", show_alert: true });
    }
    await ctx.answerCallbackQuery({ text: "Клиент в чёрном списке." });
    const card = opts.webAppUrl
      ? new InlineKeyboard().webApp(
          "Карточка клиента",
          `${opts.webAppUrl}/admin?client=${clientId}`,
        )
      : undefined;
    const msg = ctx.callbackQuery.message;
    const base = (msg && "text" in msg ? msg.text : "") || "";
    await ctx
      .editMessageText(`${base}\n⛔ В чёрном списке · ${who}`, {
        entities: msg && "entities" in msg ? msg.entities : undefined,
        reply_markup: card,
      })
      .catch(() => {});
  });

  // The manager claims the client, so colleagues don't write to them twice.
  bot.callbackQuery(/^nu:take:([0-9a-f-]{36})$/, async (ctx) => {
    const clientId = (ctx.match as RegExpMatchArray)[1];
    const c = await clientBrief(clientId).catch(() => null);
    if (!c) return ctx.answerCallbackQuery({ text: "Клиент удалён." });
    if (c.manager_id && Number(c.manager_id) !== ctx.from.id) {
      return ctx.answerCallbackQuery({
        text: "Этого клиента уже ведёт другой менеджер.",
        show_alert: true,
      });
    }
    const who = whoOf(ctx.from);
    if (!c.manager_id) await assignManager(clientId, ctx.from.id, who);
    await ctx.answerCallbackQuery({ text: "Клиент закреплён за вами." });
    if (!alreadyNoted(ctx, "🙋 Ведёт:")) await note(ctx, `🙋 Ведёт: ${who}`);
  });

  // A personal hello in the guest's language, once per client.
  bot.callbackQuery(/^nu:hi:([0-9a-f-]{36})$/, async (ctx) => {
    const clientId = (ctx.match as RegExpMatchArray)[1];
    if (alreadyNoted(ctx, "👋 Приветствие отправлено"))
      return ctx.answerCallbackQuery({ text: "Приветствие уже отправлено." });
    const c = await clientBrief(clientId).catch(() => null);
    if (!c?.tg_user_id) return ctx.answerCallbackQuery({ text: "У клиента нет Telegram." });
    const tgId = Number(c.tg_user_id);
    try {
      await sendToGuest(ctx.api, tgId, NEW_USER_HELLO[await storedGuestLang(tgId)]);
    } catch (e) {
      console.warn("[new-user] hello failed:", (e as Error).message);
      return ctx.answerCallbackQuery({
        text: "Не удалось написать клиенту (остановил бота?).",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery({ text: "Приветствие отправлено." });
    await note(ctx, `👋 Приветствие отправлено · ${whoOf(ctx.from)}`);
  });

  // A task for tomorrow: the reminder arrives with the client card button.
  bot.callbackQuery(/^nu:rem:([0-9a-f-]{36})$/, async (ctx) => {
    const clientId = (ctx.match as RegExpMatchArray)[1];
    if (alreadyNoted(ctx, "⏰ Напомню"))
      return ctx.answerCallbackQuery({ text: "Напоминание уже стоит." });
    try {
      await addTask(clientId, {
        text: "Новый пользователь бота: узнать, нашёл ли то, что искал, и предложить доступ",
        dueAt: new Date(Date.now() + DAY_MS),
        author: whoOf(ctx.from),
        assigneeId: ctx.from.id,
      });
    } catch (e) {
      console.warn("[new-user] reminder failed:", (e as Error).message);
      return ctx.answerCallbackQuery({ text: "Не удалось: клиент удалён?", show_alert: true });
    }
    await ctx.answerCallbackQuery({ text: "Напомню завтра в это же время." });
    await note(ctx, `⏰ Напомню завтра · ${whoOf(ctx.from)}`);
  });
}
