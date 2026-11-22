import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { hasPerm, isOwnerId } from "@/server/telegram-auth";
import { addMirror, listMirrors, setMirrorActive } from "@/server/mirror";
import { keepMessage } from "./screen";
import { allowSectionArt } from "./section-art";
import { recordBotError } from "./status";

// «Создать своего бота»: any guest can turn their own @BotFather bot into a
// mirror of this service — a resilient alternate entrance that runs the same
// catalogue and database, so if the main bot is ever blocked people still have
// a working door. The creator stays an ordinary user with no admin rights; a
// mirror is just another front door. Owners manage mirrors in the admin menu.
//
// Callback data: "mir:new" · "mir:x" · "mir:list" · "mir:on|off:<botId>".

const WAIT_MS = 15 * 60_000;
const awaiting = new Map<number, number>();

const T = {
  intro:
    "<b>🤖 Свой бот-зеркало</b>\n\n" +
    "Вы можете поднять собственного бота с нашим сервисом — это запасной вход на случай, " +
    "если основной бот будет недоступен. Каталог, анкеты и всё остальное — те же.\n\n" +
    "<b>Как получить токен:</b>\n" +
    "1. Откройте @BotFather → <code>/newbot</code>, придумайте имя и адрес.\n" +
    "2. BotFather пришлёт строку вида <code>123456:AA...</code> — это токен.\n" +
    "3. Пришлите <b>этот токен</b> сюда одним сообщением.\n\n" +
    "<i>Вы остаётесь обычным пользователем — токен нужен только чтобы запустить зеркало. " +
    "Админом сервиса создание зеркала вас не делает.</i>",
  ask: "Пришлите токен вашего бота от @BotFather одним сообщением.",
  bad: "Это не похоже на рабочий токен. Проверьте строку от @BotFather и пришлите ещё раз.",
  isMain: "Это токен основного бота — зеркало из него делать не нужно.",
  noDb: "Сейчас недоступно, попробуйте позже.",
  ok: (u: string) =>
    `✅ Бот @${u} принят. Ваше зеркало — запасной вход в наш сервис; оно активируется в ближайшее время.\n\n` +
    "Поделитесь ссылкой на него с друзьями как на запасной вход. Вы остаётесь обычным пользователем.",
  cancel: "Отменено.",
};

export function registerMirror(bot: Bot): void {
  const ask = async (ctx: Context) => {
    if (!ctx.from) return;
    if (!dbAvailable()) return void (await ctx.reply(T.noDb));
    awaiting.set(ctx.from.id, Date.now() + WAIT_MS);
    await ctx.reply(T.intro, {
      parse_mode: "HTML",
      ...allowSectionArt(keepMessage()),
      reply_markup: new InlineKeyboard().text("✖ Отмена", "mir:x"),
    });
  };

  bot.command("mirror", async (ctx, next) => {
    if (ctx.chat?.type !== "private") return next();
    await ask(ctx);
  });
  bot.callbackQuery("mir:new", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ask(ctx);
  });
  bot.callbackQuery("mir:x", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from) awaiting.delete(ctx.from.id);
    await ctx.editMessageReplyMarkup().catch(() => {});
    await ctx.reply(T.cancel, keepMessage());
  });

  // The guest's token message while we are waiting for it.
  bot.on("message:text", async (ctx, next) => {
    const uid = ctx.from?.id;
    if (!uid || !awaiting.has(uid) || ctx.chat.type !== "private") return next();
    if ((awaiting.get(uid) ?? 0) < Date.now()) {
      awaiting.delete(uid);
      return next();
    }
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) {
      awaiting.delete(uid);
      return next();
    }
    awaiting.delete(uid);
    try {
      const res = await addMirror(text, uid);
      if (!res.ok) {
        const msg = res.reason === "is_main" ? T.isMain : res.reason === "no_db" ? T.noDb : T.bad;
        // Let them try again right away.
        if (res.reason === "bad_token") awaiting.set(uid, Date.now() + WAIT_MS);
        return void (await ctx.reply(msg, keepMessage()));
      }
      await ctx.reply(T.ok(res.username), { parse_mode: "HTML", ...keepMessage() });
    } catch (e) {
      recordBotError(e);
      await ctx.reply(T.noDb, keepMessage()).catch(() => {});
    }
  });

  // ---- owner-side management ----
  const mayManage = (ctx: Context) => isOwnerId(ctx.from?.id) || hasPerm(ctx.from?.id, "settings");

  bot.callbackQuery("mir:list", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!mayManage(ctx)) return;
    const rows = await listMirrors().catch(() => []);
    const kb = new InlineKeyboard();
    for (const m of rows.slice(0, 30)) {
      kb.text(
        `${m.active ? "🟢" : "⚪"} @${m.username}`,
        `mir:${m.active ? "off" : "on"}:${m.botId}`,
      ).row();
    }
    kb.text("« Настройки", "m:more");
    const text = rows.length
      ? `<b>🪞 Зеркала (${rows.length})</b>\n\nБоты-зеркала, поднятые пользователями. Нажмите, чтобы включить/выключить.`
      : "<b>🪞 Зеркала</b>\n\nПока нет. Пользователи создают их кнопкой «Создать своего бота».";
    await ctx
      .editMessageText(text, { parse_mode: "HTML", reply_markup: kb })
      .catch(() => ctx.reply(text, { parse_mode: "HTML", reply_markup: kb }));
  });

  bot.callbackQuery(/^mir:(on|off):(\d{3,})$/, async (ctx) => {
    if (!mayManage(ctx))
      return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    await setMirrorActive(Number(ctx.match[2]), ctx.match[1] === "on").catch(() => {});
    await ctx.answerCallbackQuery({ text: ctx.match[1] === "on" ? "Включено" : "Выключено" });
    // Redraw the list.
    const rows = await listMirrors().catch(() => []);
    const kb = new InlineKeyboard();
    for (const m of rows.slice(0, 30)) {
      kb.text(
        `${m.active ? "🟢" : "⚪"} @${m.username}`,
        `mir:${m.active ? "off" : "on"}:${m.botId}`,
      ).row();
    }
    kb.text("« Настройки", "m:more");
    await ctx.editMessageReplyMarkup({ reply_markup: kb }).catch(() => {});
  });
}
