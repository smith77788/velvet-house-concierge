import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { hasPerm, isOwnerId } from "@/server/telegram-auth";
import { addMirror, listMirrors, setMirrorActive } from "@/server/mirror";
import { keepMessage } from "./screen";
import { allowSectionArt } from "./section-art";
import { recordBotError } from "./status";
import { guestLocale } from "@/server/inquiry";

// «Создать своего бота»: the OWNER can turn an extra @BotFather bot into a
// mirror of this service, a resilient alternate entrance that runs the same
// catalogue and database, so if the main bot is ever blocked people still have
// a working door. Guests cannot add mirrors: whoever holds a bot token can sign
// Mini App launch data for any Telegram id (see src/server/mirror.ts), so
// /mirror is silent for everyone outside ADMIN_IDS. Owners manage mirrors in
// the admin menu.
//
// Callback data: "mir:new" · "mir:x" · "mir:list" · "mir:on|off:<botId>".

const WAIT_MS = 15 * 60_000;
const awaiting = new Map<number, number>();

type Lang = "ru" | "en" | "ar";

const T: Record<
  Lang,
  {
    intro: string;
    ask: string;
    bad: string;
    isMain: string;
    noDb: string;
    ok: (u: string) => string;
    cancel: string;
    cancelBtn: string;
  }
> = {
  ru: {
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
    ok: (u) =>
      `✅ Бот @${u} принят. Ваше зеркало — запасной вход в наш сервис; оно активируется в ближайшее время.\n\n` +
      "Поделитесь ссылкой на него с друзьями как на запасной вход. Вы остаётесь обычным пользователем.",
    cancel: "Отменено.",
    cancelBtn: "✖ Отмена",
  },
  en: {
    intro:
      "<b>🤖 Your own mirror bot</b>\n\n" +
      "You can run your own bot on our service: a spare entrance in case the main bot is " +
      "unavailable. The catalogue, profiles and everything else stay the same.\n\n" +
      "<b>How to get a token:</b>\n" +
      "1. Open @BotFather → <code>/newbot</code>, choose a name and a username.\n" +
      "2. BotFather sends a line like <code>123456:AA...</code>: that is the token.\n" +
      "3. Send <b>that token</b> here in one message.\n\n" +
      "<i>You remain an ordinary user: the token is only needed to start the mirror. " +
      "Creating a mirror does not make you an admin of the service.</i>",
    ask: "Send your bot's token from @BotFather in one message.",
    bad: "This doesn't look like a valid token. Check the line from @BotFather and send it again.",
    isMain: "This is the main bot's token, it doesn't need a mirror.",
    noDb: "Not available right now, please try again later.",
    ok: (u) =>
      `✅ Bot @${u} accepted. Your mirror is a spare entrance to our service; it will be switched on shortly.\n\n` +
      "Share its link with friends as a spare entrance. You remain an ordinary user.",
    cancel: "Cancelled.",
    cancelBtn: "✖ Cancel",
  },
  ar: {
    intro:
      "<b>🤖 بوتك المرآة الخاص</b>\n\n" +
      "يمكنك تشغيل بوت خاص بك على خدمتنا: مدخل احتياطي إذا تعذّر الوصول إلى البوت الرئيسي. " +
      "الكتالوج والملفات وكل شيء آخر يبقى كما هو.\n\n" +
      "<b>كيف تحصل على الرمز (token):</b>\n" +
      "1. افتح @BotFather ← <code>/newbot</code> واختر اسمًا وعنوانًا.\n" +
      "2. سيرسل BotFather سطرًا مثل <code>123456:AA...</code>، وهذا هو الرمز.\n" +
      "3. أرسل <b>هذا الرمز</b> هنا في رسالة واحدة.\n\n" +
      "<i>تبقى مستخدمًا عاديًا: الرمز مطلوب فقط لتشغيل المرآة، " +
      "وإنشاء مرآة لا يجعلك مسؤولًا عن الخدمة.</i>",
    ask: "أرسل رمز بوتك من @BotFather في رسالة واحدة.",
    bad: "لا يبدو هذا رمزًا صالحًا. تحقّق من السطر الذي أرسله @BotFather وأرسله مرة أخرى.",
    isMain: "هذا رمز البوت الرئيسي، ولا حاجة لإنشاء مرآة منه.",
    noDb: "غير متاح الآن، يرجى المحاولة لاحقًا.",
    ok: (u) =>
      `✅ تم قبول البوت @${u}. مرآتك مدخل احتياطي إلى خدمتنا، وسيتم تفعيلها قريبًا.\n\n` +
      "شارك رابطه مع أصدقائك كمدخل احتياطي. تبقى مستخدمًا عاديًا.",
    cancel: "تم الإلغاء.",
    cancelBtn: "✖ إلغاء",
  },
};

const t = (ctx: Context) => T[guestLocale(ctx.from?.language_code)];

export function registerMirror(bot: Bot): void {
  const ask = async (ctx: Context) => {
    if (!ctx.from || !isOwnerId(ctx.from.id)) return;
    const tx = t(ctx);
    if (!dbAvailable()) return void (await ctx.reply(tx.noDb));
    awaiting.set(ctx.from.id, Date.now() + WAIT_MS);
    await ctx.reply(tx.intro, {
      parse_mode: "HTML",
      ...allowSectionArt(keepMessage()),
      reply_markup: new InlineKeyboard().text(tx.cancelBtn, "mir:x"),
    });
  };

  bot.command("mirror", async (ctx, next) => {
    if (ctx.chat?.type !== "private" || !isOwnerId(ctx.from?.id)) return next();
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
    await ctx.reply(t(ctx).cancel, keepMessage());
  });

  // The guest's token message while we are waiting for it.
  bot.on("message:text", async (ctx, next) => {
    const uid = ctx.from?.id;
    if (!uid || !awaiting.has(uid) || ctx.chat.type !== "private") return next();
    if (!isOwnerId(uid)) {
      awaiting.delete(uid);
      return next();
    }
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
    const tx = t(ctx);
    try {
      const res = await addMirror(text, uid);
      if (!res.ok) {
        const msg =
          res.reason === "is_main"
            ? tx.isMain
            : res.reason === "no_db" || res.reason === "forbidden"
              ? tx.noDb
              : tx.bad;
        // Let them try again right away.
        if (res.reason === "bad_token") awaiting.set(uid, Date.now() + WAIT_MS);
        return void (await ctx.reply(msg, keepMessage()));
      }
      await ctx.reply(tx.ok(res.username), { parse_mode: "HTML", ...keepMessage() });
    } catch (e) {
      recordBotError(e);
      await ctx.reply(tx.noDb, keepMessage()).catch(() => {});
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
      ? `<b>🪞 Зеркала (${rows.length})</b>\n\nЗапасные боты, добавленные владельцем. Нажмите, чтобы включить/выключить. Зеркала, добавленные не владельцем, выключены навсегда.`
      : "<b>🪞 Зеркала</b>\n\nПока нет. Владелец добавляет запасного бота командой /mirror.";
    await ctx
      .editMessageText(text, { parse_mode: "HTML", reply_markup: kb })
      .catch(() => ctx.reply(text, { parse_mode: "HTML", reply_markup: kb }));
  });

  bot.callbackQuery(/^mir:(on|off):(\d{3,})$/, async (ctx) => {
    if (!mayManage(ctx))
      return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const on = ctx.match[1] === "on";
    const done = await setMirrorActive(Number(ctx.match[2]), on).catch(() => false);
    await ctx.answerCallbackQuery({
      text: !done
        ? on
          ? "Нельзя: это зеркало добавил не владелец."
          : "Не получилось, попробуйте ещё раз."
        : on
          ? "Включено"
          : "Выключено",
    });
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
