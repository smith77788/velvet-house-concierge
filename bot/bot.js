// Velvet House — Telegram bot.
//
// Responsibilities:
//   1. /start → greet and open the Mini App via a REPLY-KEYBOARD web_app button.
//      This launch method is required for WebApp.sendData() to work inside the
//      Mini App (data-sending is only available for apps opened from a keyboard
//      button — not from the menu button or an inline button).
//   2. Receive inquiries sent from the Mini App as `web_app_data` and forward a
//      formatted card to the admin chat, then confirm to the client.
//
// Env (see .env.example):
//   BOT_TOKEN       — token from @BotFather
//   WEBAPP_URL      — https URL where the Mini App is hosted (must be https)
//   ADMIN_CHAT_ID   — chat id that receives new inquiries (your id or a group)
//
// Run: cp .env.example .env && edit values && npm install && npm start

import { Bot, Keyboard, GrammyError, HttpError } from "grammy";

const BOT_TOKEN = process.env.BOT_TOKEN;
const WEBAPP_URL = process.env.WEBAPP_URL;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID;

if (!BOT_TOKEN) throw new Error("BOT_TOKEN is required");
if (!WEBAPP_URL) throw new Error("WEBAPP_URL is required (https URL of the Mini App)");
if (!/^https:\/\//.test(WEBAPP_URL)) throw new Error("WEBAPP_URL must start with https://");

const bot = new Bot(BOT_TOKEN);

const CONTACT_METHOD = {
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  phone: "Телефон",
  email: "Email",
};

function escapeHtml(s = "") {
  return String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// Reply keyboard with the web_app button — REQUIRED for sendData to work.
const launchKeyboard = new Keyboard().webApp("✦ Открыть Velvet House", WEBAPP_URL).resized();

bot.command("start", async (ctx) => {
  await ctx.reply(
    [
      "<b>Velvet House</b>",
      "Частное международное агентство сопровождения.",
      "",
      "Нажмите кнопку ниже, чтобы открыть каталог и оставить запрос.",
      "Сервис доступен только для лиц старше 18 лет.",
    ].join("\n"),
    { parse_mode: "HTML", reply_markup: launchKeyboard },
  );
});

bot.command("app", async (ctx) => {
  await ctx.reply("Открыть приложение:", { reply_markup: launchKeyboard });
});

// Inquiries arrive here (WebApp.sendData from the Mini App).
bot.on("message:web_app_data", async (ctx) => {
  let data;
  try {
    data = JSON.parse(ctx.message.web_app_data.data);
  } catch {
    await ctx.reply("Не удалось прочитать заявку. Попробуйте ещё раз.");
    return;
  }

  const user = ctx.from;
  const lines = [
    "🆕 <b>Новая заявка — Velvet House</b>",
    "",
    data.profileName ? `👤 Анкета: <b>${escapeHtml(data.profileName)}</b>` : null,
    `Имя: <b>${escapeHtml(data.name)}</b>`,
    `Город: ${escapeHtml(data.city)}`,
    data.date ? `Дата: ${escapeHtml(data.date)}` : null,
    data.duration ? `Формат: ${escapeHtml(data.duration)}` : null,
    data.language ? `Язык: ${escapeHtml(data.language)}` : null,
    `Связь: ${escapeHtml(CONTACT_METHOD[data.method] || data.method)} — <b>${escapeHtml(data.contact)}</b>`,
    data.notes ? `Пожелания: ${escapeHtml(data.notes)}` : null,
    "",
    `От: ${escapeHtml([user.first_name, user.last_name].filter(Boolean).join(" "))}` +
      (user.username ? ` (@${escapeHtml(user.username)})` : "") +
      ` · id ${user.id}`,
  ].filter(Boolean);

  const card = lines.join("\n");

  if (ADMIN_CHAT_ID) {
    try {
      await ctx.api.sendMessage(ADMIN_CHAT_ID, card, { parse_mode: "HTML" });
    } catch (e) {
      console.error("Failed to notify admin:", e);
    }
  } else {
    console.warn("ADMIN_CHAT_ID not set — inquiry not forwarded:\n", card);
  }

  await ctx.reply("Спасибо! Запрос принят — консьерж свяжется с вами по указанному контакту.", {
    reply_markup: launchKeyboard,
  });
});

bot.catch((err) => {
  const e = err.error;
  if (e instanceof GrammyError) console.error("Telegram API error:", e.description);
  else if (e instanceof HttpError) console.error("Network error:", e);
  else console.error("Unknown error:", e);
});

bot.start({
  onStart: (info) => console.log(`Bot @${info.username} started (long polling).`),
});
