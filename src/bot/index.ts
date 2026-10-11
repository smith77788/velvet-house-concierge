/* eslint-disable @typescript-eslint/no-explicit-any */
import { Bot, Keyboard, InlineKeyboard, GrammyError, HttpError } from "grammy";
import type { Message } from "grammy/types";
import { parseProfileCaption, type ParsedProfile } from "./parser";
import { adminIds } from "@/server/telegram-auth";
import {
  dbAvailable,
  insertProfile,
  addPhoto,
  listProfiles,
  deleteProfile,
  updateProfile,
  setSetting,
  getSettings,
  listLeads,
  updateLeadStatus,
  getLeadById,
  type LeadStatus,
} from "@/server/db";
import {
  deliverInquiry,
  escapeHtml as esc,
  inquirySchema,
  leadKeyboard,
  LEAD_STATUS_LABEL,
} from "@/server/inquiry";
import { savePhoto, deletePhotoFiles } from "@/server/uploads";
import { CITIES } from "@/lib/cities";
import { getBotStatus, markStatus, recordBotError } from "./status";

let started = false;
let bot: Bot | null = null;

// Telegram accepts Web App buttons ONLY with an https:// URL. If WEBAPP_URL is
// set as a bare host (e.g. "x.up.railway.app"), every reply carrying the button
// is rejected with 400 and the bot looks silent — so normalize it here.
function normalizeWebAppUrl(raw?: string): string {
  const v = (raw || "").trim().replace(/\/+$/, "");
  if (!v) return "";
  if (/^https:\/\//i.test(v)) return v;
  if (/^http:\/\//i.test(v)) return v.replace(/^http:\/\//i, "https://");
  return `https://${v}`;
}

const WEBAPP_URL = normalizeWebAppUrl(process.env.WEBAPP_URL);

// Closed by default: with ADMIN_IDS unset nobody can manage profiles or
// settings (previously every Telegram user was treated as an admin).
function isAdmin(id?: number): boolean {
  return !!id && adminIds().includes(id);
}

function launchKeyboard() {
  if (!WEBAPP_URL) return undefined;
  return new Keyboard().webApp("✦ Открыть Velvet House", WEBAPP_URL).resized();
}

// Reply with a Web App button, falling back to a plain reply if Telegram
// rejects it (typically an invalid WEBAPP_URL → 400 on the button). The user is
// never left unanswered because of a broken button.
async function replyWithWebAppFallback(
  ctx: any,
  text: string,
  other: Record<string, unknown> & { reply_markup?: unknown },
): Promise<void> {
  if (!other.reply_markup) {
    await ctx.reply(text, other);
    return;
  }
  try {
    await ctx.reply(text, other);
  } catch (e) {
    console.error("[bot] reply with Web App button failed, retrying without it:", e);
    recordBotError(e);
    const rest = { ...other };
    delete rest.reply_markup;
    await ctx.reply(text, rest);
  }
}

const NON_ADMIN_HINT =
  "Здравствуйте! Чтобы открыть Velvet House, отправьте /start и нажмите кнопку приложения.";

function previewText(p: ParsedProfile, photos: number, missing: string[]): string {
  const city = CITIES.find((c) => c.slug === p.citySlug);
  const lines = [
    "🔍 <b>Предпросмотр анкеты</b> (БД не подключена — не сохранено)",
    "",
    `Имя: <b>${esc(p.name || "—")}</b>`,
    `Возраст: ${p.age || "—"}`,
    `Город: ${esc(city ? city.ru : p.cityRaw || "—")}`,
    p.heightCm ? `Рост: ${p.heightCm}` : null,
    `Языки: ${esc(p.languages.join(", ") || "—")}`,
    `Интересы: ${esc(p.interests.join(", ") || "—")}`,
    `Статус: ${p.availability}`,
    `Поездки: ${p.travelAvailable ? "да" : "нет"}`,
    p.featured ? "⭐ Featured" : null,
    `Фото: ${photos}`,
    p.bio ? `\nОписание:\n${esc(p.bio)}` : null,
  ].filter(Boolean);
  if (missing.length) lines.push("", `⚠️ Не хватает: ${esc(missing.join(", "))}`);
  lines.push("", "Подключите DATABASE_URL, чтобы анкеты сохранялись.");
  return lines.join("\n");
}

async function downloadPhoto(fileId: string): Promise<Buffer | null> {
  const token = process.env.BOT_TOKEN;
  if (!token || !bot) return null;
  try {
    const file = await bot.api.getFile(fileId);
    if (!file.file_path) return null;
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch (e) {
    console.error("downloadPhoto failed:", e);
    return null;
  }
}

function largestPhotoId(msg: Message): string | null {
  const photos = msg.photo;
  if (photos && photos.length) return photos[photos.length - 1].file_id;
  return null;
}

// Handle one logical post (single message or a collected media group).
async function handleProfilePost(ctx: any, messages: Message[]) {
  const caption =
    messages.map((m) => m.caption ?? m.text ?? "").find((c) => c && c.trim().length > 0) || "";
  const photoIds = messages.map(largestPhotoId).filter((x): x is string => !!x);

  if (!caption && photoIds.length === 0) return;

  const { data, missing } = parseProfileCaption(caption);

  if (!dbAvailable()) {
    await ctx.reply(previewText(data, photoIds.length, missing), { parse_mode: "HTML" });
    return;
  }

  const settings = await getSettings();

  // Optional: accept profile posts only when forwarded from the configured channel.
  const src = (settings.source_channel || "").trim().replace(/^@/, "").toLowerCase();
  if (src) {
    const origin = (messages[0] as any).forward_origin;
    const chat = origin?.chat;
    const candidates = [
      chat?.username?.toLowerCase(),
      String(chat?.id ?? ""),
      chat?.title?.toLowerCase(),
    ].filter(Boolean);
    if (!candidates.includes(src)) {
      await ctx.reply(
        `Принимаю анкеты только пересылкой из канала @${esc(src)}. Перешлите пост оттуда.`,
        { parse_mode: "HTML" },
      );
      return;
    }
  }

  const status: "draft" | "published" = settings.auto_publish === "0" ? "draft" : "published";

  if (missing.length) {
    await ctx.reply(
      `⚠️ Не хватает полей: <b>${esc(missing.join(", "))}</b>.\n` +
        "Добавьте их в подпись и перешлите пост снова.\n\n" +
        "Шаблон:\nИмя: …\nВозраст: …\nГород: …\nЯзыки: …\nИнтересы: …\nОписание: …",
      { parse_mode: "HTML" },
    );
    return;
  }

  try {
    const id = await insertProfile({
      name: data.name,
      age: data.age,
      city_slug: data.citySlug,
      languages: data.languages,
      interests: data.interests,
      short_intro: data.shortIntro,
      bio: data.bio,
      height_cm: data.heightCm,
      availability: data.availability,
      travel_available: data.travelAvailable,
      featured: data.featured,
      status,
      source_message_id: messages[0]?.message_id ?? null,
    });

    let saved = 0;
    for (let i = 0; i < photoIds.length; i++) {
      const buf = await downloadPhoto(photoIds[i]);
      if (!buf) continue;
      const name = await savePhoto(buf, ".jpg");
      await addPhoto(id, name, i);
      saved++;
    }

    const kb = new InlineKeyboard();
    if (WEBAPP_URL) kb.webApp("Открыть в приложении", `${WEBAPP_URL}/profiles/${id}`);
    await replyWithWebAppFallback(
      ctx,
      `✅ Анкета сохранена: <b>${esc(data.name)}</b> (${data.age}), фото: ${saved}.\n` +
        `Статус: ${status === "published" ? "опубликована" : "черновик — /show " + id.slice(0, 8)}\n` +
        `ID: <code>${id}</code>\n` +
        `Команды: /list · /hide ${id.slice(0, 8)} · /feature ${id.slice(0, 8)} · /delete ${id.slice(0, 8)}`,
      { parse_mode: "HTML", reply_markup: kb.inline_keyboard.length ? kb : undefined },
    );
  } catch (e) {
    console.error("save profile failed:", e);
    await ctx.reply("❌ Не удалось сохранить анкету. Проверьте DATABASE_URL и логи.");
  }
}

// ---- media group buffering ----
type Bucket = { messages: Message[]; timer: ReturnType<typeof setTimeout>; ctx: any };
const groups = new Map<string, Bucket>();

async function resolveByShortId(short: string) {
  const all = await listProfiles();
  return all.find((p) => p.id === short || p.id.startsWith(short));
}

export function startBot(): void {
  // Also check the shared (globalThis) status: if this module were ever
  // evaluated twice, a second poller would cause a 409 Conflict.
  if (started || getBotStatus().started) return;
  const token = process.env.BOT_TOKEN;
  if (!token) {
    console.log("[bot] BOT_TOKEN not set — bot disabled.");
    return;
  }
  if (adminIds().length === 0) {
    console.warn(
      "[bot] ADMIN_IDS is empty — admin commands are disabled and inquiries are only " +
        "stored in the DB. Set ADMIN_IDS to your Telegram user id.",
    );
  }
  started = true;
  bot = new Bot(token);
  markStatus({ started: true, startedAt: new Date().toISOString() });
  console.log(
    `[bot] config: webapp=${WEBAPP_URL || "—"} admins=${adminIds().length} db=${dbAvailable() ? "on" : "off"}`,
  );

  // Diagnostics: log every incoming update so Railway logs show whether
  // messages reach the bot at all (no message bodies beyond a short preview).
  // Only commands are logged verbatim — never free text from guests.
  bot.use(async (ctx, next) => {
    const text = ctx.message?.text ?? "";
    const kind = text.startsWith("/")
      ? text.split(/\s/, 1)[0]
      : ctx.message
        ? "[message]"
        : "[update]";
    console.log(
      `[bot] update #${ctx.update.update_id} from ${ctx.from?.id ?? "?"}` +
        `${isAdmin(ctx.from?.id) ? " (admin)" : ""}: ${kind}`,
    );
    await next();
  });

  bot.command("start", async (ctx) => {
    const text = [
      "<b>Velvet House</b>",
      "Частное международное агентство сопровождения.",
      "",
      WEBAPP_URL ? "Откройте приложение кнопкой ниже." : "Приложение подключается…",
      isAdmin(ctx.from?.id)
        ? "\n<b>Админ:</b> перешлите пост-анкету из канала (фото + подпись по шаблону), чтобы добавить анкету. /admin — админ-панель, /help — команды."
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    // Falls back to a plain reply if the Web App button is rejected.
    await replyWithWebAppFallback(ctx, text, {
      parse_mode: "HTML",
      reply_markup: launchKeyboard(),
    });
  });

  // Admin panel: an INLINE Web App button. Mini Apps opened from a reply-keyboard
  // button (or a plain link) do not receive signed initData with the user, so
  // the /admin page could never authorize them. Inline buttons always do.
  bot.command("admin", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      console.log(`[bot] /admin refused for ${ctx.from?.id ?? "?"} (not in ADMIN_IDS)`);
      await ctx.reply(NON_ADMIN_HINT);
      return;
    }
    if (!WEBAPP_URL) {
      await ctx.reply("WEBAPP_URL не задан на сервере — кнопку админки показать нельзя.");
      return;
    }
    const kb = new InlineKeyboard().webApp("⚙︎ Открыть админку", `${WEBAPP_URL}/admin`);
    await replyWithWebAppFallback(
      ctx,
      [
        "<b>Админка Velvet House</b>",
        "Нажмите кнопку ниже — она открывает панель с подписанными данными Telegram.",
        `Ваш Telegram ID: <code>${ctx.from?.id ?? "—"}</code>`,
        "",
        "Если кнопка не появилась — проверьте WEBAPP_URL командой /status.",
      ].join("\n"),
      { parse_mode: "HTML", reply_markup: kb },
    );
  });

  bot.command("help", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply(NON_ADMIN_HINT);
      return;
    }
    await ctx.reply(
      [
        "<b>Команды администратора</b>",
        "Переслать/отправить пост (фото + подпись по шаблону) — добавить анкету.",
        "",
        "Шаблон подписи:",
        "<code>Имя: Алиса",
        "Возраст: 24",
        "Город: Москва",
        "Рост: 175",
        "Языки: Русский, Английский",
        "Интересы: Искусство, Гастрономия",
        "Статус: свободна",
        "Поездки: да",
        "Featured: нет",
        "Описание: текст…</code>",
        "",
        "/admin — открыть админ-панель (кнопка Mini App)",
        "/leads — открытые заявки",
        "/list — список анкет",
        "/feature &lt;id&gt; — вкл/выкл «избранное»",
        "/hide &lt;id&gt; — скрыть, /show &lt;id&gt; — опубликовать",
        "/delete &lt;id&gt; — удалить",
        "/settings — контакты, /set &lt;ключ&gt; &lt;значение&gt;",
        "(ключи: telegram, whatsapp, email, phone, hours)",
        "/status — состояние бота и БД",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.command("status", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return;
    const st = getBotStatus();
    let profilesLine = "Анкет: — (БД не подключена)";
    if (st.dbAvailable) {
      try {
        const all = await listProfiles();
        const published = all.filter((p) => p.status === "published").length;
        profilesLine = `Анкет: ${all.length} (опубликовано: ${published})`;
      } catch (e) {
        console.error("[bot] /status listProfiles failed:", e);
        profilesLine = "Анкет: ошибка запроса к БД (см. логи)";
      }
    }
    const yn = (v: boolean) => (v ? "да" : "нет");
    await ctx.reply(
      [
        "<b>Статус бота</b>",
        `Бот: ${st.username ? "@" + esc(st.username) : "—"}`,
        `Запущен: ${yn(st.started)}${st.startedAt ? ` (${st.startedAt})` : ""}`,
        `Long polling: ${yn(st.polling)}${st.pollingSince ? ` (с ${st.pollingSince})` : ""}`,
        `WEBAPP_URL: ${WEBAPP_URL ? esc(WEBAPP_URL) : "не задан"}`,
        `БД: ${st.dbAvailable ? "подключена" : "не подключена"}`,
        profilesLine,
        st.lastError
          ? `Последняя ошибка (${st.lastError.at}):\n<code>${esc(st.lastError.message)}</code>`
          : "Ошибок не зафиксировано.",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.command("list", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const all = await listProfiles();
    if (!all.length) return ctx.reply("Анкет пока нет. Перешлите пост из канала.");
    const lines = all
      .slice(0, 50)
      .map(
        (p) =>
          `${p.featured ? "⭐" : "•"} <b>${esc(p.name)}</b> ${p.age}, ${esc(p.city_slug)} ` +
          `[${p.status === "published" ? "виден" : "скрыт"}] <code>${p.id.slice(0, 8)}</code>`,
      );
    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  const adminAction = (name: string, fn: (id: string, ctx: any) => Promise<string>) =>
    bot!.command(name, async (ctx) => {
      if (!isAdmin(ctx.from?.id)) return;
      if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
      const arg = ctx.match?.toString().trim();
      if (!arg) return ctx.reply(`Укажите id: /${name} <id>`);
      const p = await resolveByShortId(arg);
      if (!p) return ctx.reply("Анкета не найдена.");
      const msg = await fn(p.id, ctx);
      await ctx.reply(msg, { parse_mode: "HTML" });
    });

  adminAction("delete", async (id) => {
    await deletePhotoFiles(await deleteProfile(id));
    return "🗑 Удалено.";
  });
  adminAction("feature", async (id, ctx) => {
    const p = await resolveByShortId(id);
    await updateProfile(id, { featured: !p!.featured });
    return p!.featured ? "Снято с «избранного»." : "⭐ Добавлено в «избранное».";
  });
  adminAction("hide", async (id) => {
    await updateProfile(id, { status: "draft" });
    return "Скрыто из каталога.";
  });
  adminAction("show", async (id) => {
    await updateProfile(id, { status: "published" });
    return "Опубликовано.";
  });

  bot.command("settings", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const s = await getSettings();
    const contact = ["telegram", "whatsapp", "email", "phone", "hours"];
    await ctx.reply(
      [
        "<b>Контакты</b>",
        ...contact.map((k) => `${k}: ${esc(s[k] || "—")}`),
        "",
        "<b>Настройки</b>",
        `auto_publish: ${s.auto_publish === "0" ? "0 (черновик)" : "1 (сразу публиковать)"}`,
        `source_channel: ${esc(s.source_channel || "— (любой источник)")}`,
        "",
        "Изменить: /set &lt;ключ&gt; &lt;значение&gt;",
        "Напр.: /set auto_publish 0 · /set source_channel @mychannel",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.command("set", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const arg = ctx.match?.toString().trim() ?? "";
    const sp = arg.indexOf(" ");
    if (sp < 0) return ctx.reply("Формат: /set <ключ> <значение>");
    const key = arg.slice(0, sp).trim().toLowerCase();
    const value = arg.slice(sp + 1).trim();
    const allowed = [
      "telegram",
      "whatsapp",
      "email",
      "phone",
      "hours",
      "auto_publish",
      "source_channel",
    ];
    if (!allowed.includes(key))
      return ctx.reply(`Ключ должен быть одним из: ${allowed.join(", ")}`);
    await setSetting(key, value);
    await ctx.reply(`✅ ${key} = ${esc(value)}`);
  });

  // Posts with photos (single or media group) → profile.
  bot.on("message:photo", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return;
    const msg = ctx.message;
    const gid = msg.media_group_id;
    if (!gid) {
      await handleProfilePost(ctx, [msg]);
      return;
    }
    const existing = groups.get(gid);
    if (existing) {
      existing.messages.push(msg);
      clearTimeout(existing.timer);
      existing.timer = setTimeout(() => flushGroup(gid), 1500);
    } else {
      const bucket: Bucket = {
        messages: [msg],
        ctx,
        timer: setTimeout(() => flushGroup(gid), 1500),
      };
      groups.set(gid, bucket);
    }
  });

  // Text-only template post (no photos).
  bot.on("message:text", async (ctx, next) => {
    if (ctx.message.text?.startsWith("/")) return next();
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply(NON_ADMIN_HINT);
      return;
    }
    if (/[:：]/.test(ctx.message.text || "")) {
      await handleProfilePost(ctx, [ctx.message]);
    }
  });

  // Lead status buttons attached to every new-inquiry notification.
  bot.callbackQuery(/^lead:(new|in_progress|closed):([0-9a-f-]{36})$/, async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.answerCallbackQuery({ text: "Недостаточно прав." });
      return;
    }
    if (!dbAvailable()) {
      await ctx.answerCallbackQuery({ text: "БД не подключена." });
      return;
    }
    const [, status, id] = ctx.match as RegExpMatchArray;
    const lead = await getLeadById(id);
    if (!lead) {
      await ctx.answerCallbackQuery({ text: "Заявка не найдена (удалена?)." });
      return;
    }
    await updateLeadStatus(id, status as LeadStatus);
    const who = ctx.from.username ? "@" + ctx.from.username : ctx.from.first_name;
    await ctx.answerCallbackQuery({ text: `Статус: ${LEAD_STATUS_LABEL[status]}` });
    const msg = ctx.callbackQuery.message;
    const base = (msg && "text" in msg ? msg.text : "") || "";
    // Keep the original card (as plain text: Telegram returns it without
    // formatting), replacing the trailing status line, if any.
    const body = base.replace(/\n\nСтатус: .*$/s, "");
    try {
      await ctx.editMessageText(
        `${body}\n\nСтатус: ${LEAD_STATUS_LABEL[status]} · ${who || "админ"}`,
        { reply_markup: leadKeyboard(id, status) },
      );
    } catch (e) {
      // "message is not modified" and similar are harmless.
      console.warn("[bot] lead card edit skipped:", (e as Error).message);
    }
  });

  bot.command("leads", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const open = (await listLeads(100)).filter((l) => l.status !== "closed").slice(0, 20);
    if (!open.length) return ctx.reply("Открытых заявок нет. 🎉");
    const lines = open.map(
      (l) =>
        `${l.status === "new" ? "🆕" : "🟡"} <b>${esc(l.name)}</b>, ${esc(l.city)} — ` +
        `${esc(l.contact)}${l.profile_name ? ` · ${esc(l.profile_name)}` : ""}`,
    );
    const kb = new InlineKeyboard();
    if (WEBAPP_URL) kb.webApp("Все заявки в админке", `${WEBAPP_URL}/admin`);
    await replyWithWebAppFallback(
      ctx,
      [`<b>Открытые заявки (${open.length})</b>`, ...lines].join("\n"),
      {
        parse_mode: "HTML",
        reply_markup: kb.inline_keyboard.length ? kb : undefined,
      },
    );
  });

  // Inquiries sent from the Mini App via WebApp.sendData arrive here as a
  // web_app_data service message. Without this handler every booking request
  // was silently dropped: this is the core "the site does nothing" bug.
  bot.on("message:web_app_data", async (ctx) => {
    await handleWebAppData(ctx);
  });

  bot.catch((err) => {
    const e = err.error;
    recordBotError(e);
    if (e instanceof GrammyError) {
      console.error(`[bot] API error (${e.error_code}):`, e.description);
      // 409 Conflict surfaces here (not as a bot.start() rejection) when the
      // getUpdates loop collides with another consumer of this token.
      if (e.error_code === 409) {
        console.error(
          "[bot] 409 Conflict — another process is polling this BOT_TOKEN. " +
            "Run exactly ONE replica (Railway: set replicas = 1) and make sure " +
            "no webhook is set for this token.",
        );
      }
    } else if (e instanceof HttpError) {
      console.error("[bot] network error:", e);
    } else {
      console.error("[bot] handler error:", e);
    }
  });

  // bot.start() resolves only once polling STOPS, so it must not be awaited
  // here. Run the pre-flight + launch in the background and surface any
  // startup rejection loudly — otherwise a failed start is silently swallowed.
  void launchPolling(bot);
}

// Clear any webhook (a set webhook makes getUpdates fail with 409) and start
// long polling. Logs loudly on failure without crashing the HTTP server.
async function launchPolling(b: Bot): Promise<void> {
  try {
    // If a webhook is configured, bot.start() (getUpdates) fails with 409.
    // Deleting it first is the single most common fix for "bot won't start".
    await b.api.deleteWebhook({ drop_pending_updates: true });
    console.log("[bot] webhook cleared — starting long polling…");
  } catch (e) {
    // Non-fatal: continue to bot.start(), which will report the real problem.
    console.error("[bot] deleteWebhook failed (continuing to start anyway):", e);
    recordBotError(e);
  }

  try {
    await b.start({
      drop_pending_updates: true,
      onStart: (info) => {
        markStatus({
          polling: true,
          username: info.username,
          pollingSince: new Date().toISOString(),
        });
        console.log(`[bot] @${info.username} started (long polling).`);
      },
    });
    // bot.start() resolves only when polling stops (e.g. bot.stop()).
    markStatus({ polling: false });
    console.log("[bot] long polling stopped.");
  } catch (e) {
    markStatus({ polling: false });
    recordBotError(e);
    console.error("[bot] FAILED to start long polling:", e);
    console.error(
      "[bot] A 409 Conflict means another process is calling getUpdates for this " +
        "BOT_TOKEN — ensure only ONE replica runs (Railway: set replicas = 1), " +
        "and that no webhook is set for this token.",
    );
    // Leave `started` = true: a single clear failure beats a per-request retry
    // storm. Fix the cause (replicas/webhook/token) and redeploy.
  }
}

function flushGroup(gid: string) {
  const bucket = groups.get(gid);
  if (!bucket) return;
  groups.delete(gid);
  handleProfilePost(bucket.ctx, bucket.messages).catch((e) => console.error("flushGroup:", e));
}

// ---- inquiries (Mini App → bot, legacy WebApp.sendData path) ----

async function handleWebAppData(ctx: any): Promise<void> {
  const raw = ctx.message?.web_app_data?.data;
  if (!raw) return;

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    console.error("[bot] web_app_data: invalid JSON payload");
    await ctx.reply("Не удалось обработать заявку. Попробуйте ещё раз из приложения.");
    return;
  }

  if ((json as { type?: string } | null)?.type !== "inquiry") {
    console.log("[bot] web_app_data: ignored non-inquiry payload");
    return;
  }

  const parsed = inquirySchema.safeParse(json);
  if (!parsed.success) {
    await ctx.reply("Заявка заполнена не полностью. Откройте приложение и отправьте её снова.");
    return;
  }

  const result = await deliverInquiry(parsed.data, ctx.from, "Mini App (кнопка /start)");
  try {
    await ctx.reply(
      result.ok
        ? "✅ Заявка отправлена. Консьерж свяжется с вами в ближайшее время."
        : "Не удалось передать заявку. Пожалуйста, попробуйте позже.",
    );
  } catch {
    /* the Mini App may already be closing — safe to ignore */
  }
}
