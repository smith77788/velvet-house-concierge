import { createHash } from "node:crypto";
import { autoTextOverride, refreshAutoTexts } from "./auto-messages";
import { stoplistBadge, stoplistEntry } from "./client-stoplist";
import { leadRiskCheck, riskStopRow } from "./lead-risk";
import { kickAgent, queueAgentForLead } from "./model-agent";
import type { InlineKeyboardMarkup } from "grammy/types";
import { adminIdsWith } from "./telegram-auth";
import type { StaffPerm } from "@/lib/staff-perms";
import { escapeHtml } from "./html";
import { requestReview } from "./reviews";
import { retryInBackground, SendError } from "./send-retry";
import { fixedWindowLimiter } from "@/lib/rate-limit";
import { classifyDeliveryFailure } from "@/lib/bot-reachability";
import { reportError } from "./alerts";
import { countFulfilled, loyaltyBadge, referralText } from "./loyalty";
import {
  dbAvailable,
  getLeadById,
  insertLeadIdempotent,
  updateLeadStatus,
  type LeadOutcome,
  type LeadStatus,
} from "./db";
import { logBotMessage } from "./dialogs";
import { inquirySchema, type Inquiry } from "@/lib/inquiry.schemas";
import { linkNewLead, recordLeadStatusEvent, wantsStatusUpdates, type TgProfile } from "./crm";
import { memberBadge } from "./club";
import { recordLeadStatus } from "./analytics";
import { CALENDAR_TZ, formatDay, isDayKey, todayKey, urgencyOf } from "@/lib/calendar";
import { cityName } from "@/lib/cities";
import { webAppUrl } from "./webapp-url";
import { formatAlternatives, offerRow, requestedProfileState } from "./alternatives";
import { hasConciergeBrief, normalizeConciergeBrief } from "@/lib/concierge-brief";
import { allowDistributedRateLimit } from "./distributed-rate-limit";
import { noteBotSend, vanishTimerOf } from "./vanish";
import { quietBody } from "./quiet";
import {
  botBlockedAt,
  ConfirmedBotBlock,
  observeBotReachability,
  observeDeliveryFailure,
} from "./bot-reachability";
import { botIdFromToken } from "@/lib/bot-reachability";

// Inquiry (lead) intake shared by every entry point: the website / Mini App
// server function (src/lib/inquiry.server.ts) and the bot's web_app_data
// handler. One place validates, stores and notifies, so a lead is never lost
// because of how the Mini App happened to be opened.

export { inquirySchema, type Inquiry };

/** Stable retry identity for a composer submission. Contact data is hashed and
 * never used as an idempotency key in logs or Telegram messages. */
export function inquiryIdempotencyKey(
  inquiry: Omit<Inquiry, "idempotencyKey">,
  senderId?: number | null,
): string {
  const canonical = [
    senderId ?? "anonymous",
    inquiry.profileId ?? "",
    inquiry.profileName ?? "",
    inquiry.name,
    inquiry.city,
    inquiry.date ?? "",
    inquiry.duration ?? "",
    inquiry.language ?? "",
    inquiry.method,
    inquiry.contact,
    inquiry.notes ?? "",
    JSON.stringify(normalizeConciergeBrief(inquiry.brief) ?? null),
    inquiry.locale,
  ]
    .map((value) => String(value).trim().normalize("NFKC").toLocaleLowerCase("en-US"))
    .join("\u001f");
  return `inquiry:${createHash("sha256").update(canonical).digest("hex")}`;
}

export type InquirySender = {
  id?: number;
  username?: string;
  first_name?: string;
  last_name?: string;
  language_code?: string;
  is_premium?: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const METHOD_LABEL: Record<string, string> = {
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  phone: "Телефон",
  email: "Email",
};

export { escapeHtml };

/** A shared profile link: p_<id> from a guest, c_<id> from our channel. */
export const PROFILE_START_RE = /^([pc])_([0-9a-f-]{36})$/i;

/** What a /start parameter means, in words a manager understands. */
export function startSourceLabel(
  param: string | null | undefined,
  profileName?: string | null,
): string | null {
  const p = (param ?? "").trim();
  if (!p) return null;
  const shared = PROFILE_START_RE.exec(p);
  if (shared) {
    const where = shared[1].toLowerCase() === "c" ? "из канала" : "по ссылке";
    return profileName
      ? `пришёл ${where} на анкету <b>${escapeHtml(profileName)}</b>`
      : `пришёл ${where} на анкету`;
  }
  if (/^ref_/i.test(p)) return "по приглашению другого клиента";
  if (/^src_/i.test(p)) return `рекламная ссылка <code>${escapeHtml(p)}</code>`;
  if (p === "bonus") return "ссылка на бонус";
  if (p === "profile") return "ссылка на личный кабинет";
  return `<code>${escapeHtml(p)}</code>`;
}

/** Admin notification for the first private chat opened by a Telegram user. */
export function formatNewBotUser(
  from: InquirySender & { id: number },
  startParam?: string | null,
  extra: { profileName?: string | null; newToday?: number; warmup?: boolean } = {},
): string {
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ") || "гость";
  const source = startSourceLabel(startParam, extra.profileName);
  return [
    "👤 <b>Новый пользователь бота</b>",
    `Имя: <b>${escapeHtml(name)}</b>`,
    from.username ? `Username: @${escapeHtml(from.username)}` : null,
    `Telegram ID: <code>${from.id}</code>`,
    from.language_code ? `Язык: ${escapeHtml(from.language_code)}` : null,
    from.is_premium ? "Telegram Premium: да" : null,
    `Источник: ${source ?? "нашёл бота сам"}`,
    extra.newToday && extra.newToday > 1 ? `Новых за сутки: ${extra.newToday}` : null,
    "",
    "<i>Лучше всего написать в первые 10 минут, пока человек в боте.</i>",
    extra.warmup
      ? "<i>Авто-прогрев включён: подборка через час, «как это работает» через сутки, " +
        "закрытый каталог через 3 дня. Когда начнёт смотреть анкеты, пришлю 🔥.</i>"
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

type InlineButton =
  | { text: string; callback_data: string }
  | { text: string; web_app: { url: string } }
  | { text: string; url: string };

/**
 * Buttons under the new-user alert: open the client card, write or say hello,
 * take the client, offer paid access or grant it, remind tomorrow, or put them
 * on the black list. CRM buttons need the client's id; without a database
 * only the access buttons stay.
 */
export function newBotUserKeyboard(
  tgUserId: number,
  clientId: string | null,
  webAppUrl: string,
  username?: string | null,
  confirmBlock = false,
): { inline_keyboard: InlineButton[][] } {
  if (clientId && confirmBlock) {
    return {
      inline_keyboard: [
        [
          { text: "⛔ Да, в чёрный список", callback_data: `nu:blk:${clientId}` },
          { text: "Отмена", callback_data: `nu:menu:${tgUserId}:${clientId}` },
        ],
      ],
    };
  }
  const rows: InlineButton[][] = [];
  if (clientId) {
    const first: InlineButton[] = [];
    if (webAppUrl)
      first.push({
        text: "Карточка клиента",
        web_app: { url: `${webAppUrl}/admin?client=${clientId}` },
      });
    first.push({ text: "💬 Написать", callback_data: `inbox:show:${clientId}` });
    rows.push(first);
    rows.push([
      { text: "👋 Поприветствовать", callback_data: `nu:hi:${clientId}` },
      { text: "🙋 Беру себе", callback_data: `nu:take:${clientId}` },
    ]);
  }
  rows.push([
    { text: "💳 Предложить оплату", callback_data: `club:bill:${tgUserId}:all` },
    { text: "🎁 Доступ 30 дней", callback_data: `club:grant:${tgUserId}:30:all` },
  ]);
  if (clientId)
    rows.push([
      { text: "⏰ Напомнить завтра", callback_data: `nu:rem:${clientId}` },
      { text: "⛔ В чёрный список", callback_data: `nu:block:${tgUserId}:${clientId}` },
    ]);
  const handle = username?.replace(/^@/, "");
  if (handle && /^[A-Za-z0-9_]{4,32}$/.test(handle))
    rows.push([{ text: `Открыть @${handle} в Telegram`, url: `https://t.me/${handle}` }]);
  return { inline_keyboard: rows };
}

/** Admin notification text (Telegram HTML parse mode). All user input is escaped. */
export function formatInquiry(d: Inquiry, from?: InquirySender, source?: string): string {
  const esc = escapeHtml;
  return [
    urgencyOf(d.date, todayKey()) === "today"
      ? "📩 <b>Новая заявка · ⚡ на сегодня</b>"
      : urgencyOf(d.date, todayKey()) === "tomorrow"
        ? "📩 <b>Новая заявка · на завтра</b>"
        : "📩 <b>Новая заявка</b>",
    "",
    d.profileName ? `Анкета: <b>${esc(d.profileName)}</b>` : null,
    `Имя: <b>${esc(d.name || "—")}</b>`,
    `Город: ${esc(d.city || "—")}`,
    d.date ? `Дата: ${esc(isDayKey(d.date) ? formatDay(d.date, "ru", true) : d.date)}` : null,
    d.duration ? `Формат: ${esc(d.duration)}` : null,
    d.language ? `Язык: ${esc(d.language)}` : null,
    `Связь: ${esc(METHOD_LABEL[d.method] || d.method || "—")} — <b>${esc(d.contact || "—")}</b>`,
    hasConciergeBrief(d.brief) && d.brief ? `\nКонтекст подбора:\n${formatBrief(d.brief)}` : null,
    d.notes ? `\nКомментарий:\n${esc(d.notes)}` : null,
    from?.id
      ? `\nОт: ${from.username ? "@" + esc(from.username) : esc(from.first_name || "гость")} (<code>${from.id}</code>)`
      : null,
    source ? `Источник: ${esc(source)}` : null,
  ]
    .filter((x) => x !== null)
    .join("\n");
}

function formatBrief(brief: NonNullable<Inquiry["brief"]>): string {
  const values = [
    brief.city ? `Город: ${escapeHtml(brief.city)}` : null,
    brief.date ? `Дата: ${escapeHtml(brief.date)}` : null,
    (brief.legs ?? []).length > 1
      ? `Маршрут: ${escapeHtml((brief.legs ?? []).map((leg) => `${leg.city} · ${leg.date}`).join(" → "))}`
      : null,
    brief.budget ? `Бюджет: ${escapeHtml(brief.budget)}` : null,
    brief.services.length ? `Услуги: ${escapeHtml(brief.services.join(", "))}` : null,
  ];
  return values.filter((value): value is string => value !== null).join("\n");
}

export const LEAD_STATUS_LABEL: Record<string, string> = {
  new: "🆕 новая",
  in_progress: "🟡 в работе",
  closed: "✅ закрыта",
  lost: "✖ не договорились",
};

const TG_USERNAME = /^[a-z][a-z0-9_]{4,31}$/i;

/**
 * A link that opens a chat with the guest: their Telegram profile (from the
 * signed Mini App data, or a @username they typed) or their WhatsApp number.
 * Null when the guest left only a phone or an email.
 */
export function clientChatUrl(lead: {
  tg_username?: string | null;
  method?: string | null;
  contact?: string | null;
}): string | null {
  if (lead.tg_username && TG_USERNAME.test(lead.tg_username)) {
    return `https://t.me/${lead.tg_username}`;
  }
  const contact = (lead.contact ?? "").trim();
  if (lead.method === "telegram") {
    const name = contact
      .replace(/^https?:\/\//i, "")
      .replace(/^(?:t\.me|telegram\.me)\//i, "")
      .replace(/^@/, "");
    if (TG_USERNAME.test(name)) return `https://t.me/${name}`;
  }
  if (lead.method === "whatsapp") {
    const digits = contact.replace(/\D/g, "");
    if (digits.length >= 8 && digits.length <= 15) return `https://wa.me/${digits}`;
  }
  return null;
}

/** The status button that replaces «Ответить от бота» for a guest who blocked the bot. */
export const GUEST_BLOCKED_BUTTON = "🚫 Гость заблокировал бота";

/** What a manager reads after tapping that button. ≤200 chars (Telegram alert limit). */
export function guestBlockedAlert(blockedAt: string | Date | null | undefined): string {
  const d = blockedAt ? new Date(blockedAt) : null;
  const when =
    d && Number.isFinite(d.getTime())
      ? ` ${d.toLocaleString("ru-RU", { timeZone: CALENDAR_TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`
      : "";
  return (
    `Гость заблокировал бота${when}. Сообщения от бота не доходят, напоминания по заявке ` +
    "остановлены. Пометка снимется сама, когда гость снова напишет боту."
  ).slice(0, 200);
}

/**
 * Inline buttons under a lead: move it through its statuses and, when the guest
 * can be reached in a messenger, open the chat with them in one tap.
 */
export function leadKeyboard(
  leadId: string,
  status = "new",
  chatUrl?: string | null,
  /** The guest wrote from Telegram: they can be answered from the bot. */
  botReply = false,
  /**
   * The guest blocked the bot (or deleted the account): nothing sent from the
   * bot reaches them. The bot answer buttons give way to a status button that
   * explains it; a personal chat link (another account) stays.
   */
  guestBlocked = false,
): InlineKeyboardMarkup {
  const btn = (text: string, to: string) => ({ text, callback_data: `lead:${to}:${leadId}` });
  // Closing asks how it ended: a request that fell through must not get a
  // review invitation, a loyalty point or a "book again" message later.
  const close = [btn("✅ Состоялась", "closed"), btn("✖ Не договорились", "lost")];
  const rows =
    status === "closed" || status === "lost"
      ? [[btn("↩︎ Вернуть", "new")]]
      : status === "in_progress"
        ? [close]
        : [[btn("🟡 В работу", "in_progress")], close];
  const label = chatUrl?.startsWith("https://wa.me/")
    ? "💬 Написать в WhatsApp"
    : botReply || guestBlocked
      ? "👤 Написать лично"
      : "💬 Написать клиенту";
  // Answering from the bot comes first: the guest gets it in the chat they
  // already have with the bot, and the reply stays in their card.
  const open = status !== "closed" && status !== "lost";
  if (guestBlocked && open) {
    const status = [[{ text: GUEST_BLOCKED_BUTTON, callback_data: `lead:blk:${leadId}` }]];
    const personal = chatUrl ? [[{ text: label, url: chatUrl }]] : [];
    return { inline_keyboard: [...status, ...personal, ...rows] };
  }
  const contact = [
    ...(botReply && open
      ? [
          { text: "✍️ Ответить от бота", callback_data: `lead:reply:${leadId}` },
          { text: "⚡ Быстрый ответ", callback_data: `lead:qr:${leadId}` },
        ]
      : []),
  ];
  // The personal chat goes on its own row: three buttons in one row get their
  // labels cut on a phone.
  const personal = chatUrl ? [[{ text: label, url: chatUrl }]] : [];
  return { inline_keyboard: [...(contact.length ? [contact] : []), ...personal, ...rows] };
}

const INQUIRY_REACHABILITY_WAIT_MS = 500;

// Telegram already decided the outcome. The optional observation can finish
// later, but its latency or failure must not delay the notification result.
async function waitForInquiryReachability(write: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      write.catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, INQUIRY_REACHABILITY_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Send one HTML message via the Bot API; throws when Telegram refuses it. */
async function sendMessage(chatId: number, text: string, replyMarkup?: unknown): Promise<void> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) throw new Error("BOT_TOKEN not set");
  const botId = botIdFromToken(token);
  if (await botBlockedAt(chatId, botId)) throw new ConfirmedBotBlock();
  // A receipt belongs to the sending bot and cannot overwrite a newer inbound update.
  const attemptStartedAt = new Date();
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      quietBody("sendMessage", {
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    ),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      description?: string;
      parameters?: { retry_after?: number };
    } | null;
    const error = new SendError(
      `sendMessage to ${chatId} failed: HTTP ${res.status}`,
      res.status,
      body?.parameters?.retry_after,
      body?.description,
    );
    await waitForInquiryReachability(
      observeDeliveryFailure(botId, chatId, error, attemptStartedAt),
    );
    throw error;
  }
  await waitForInquiryReachability(
    observeBotReachability(botId, chatId, "active", "telegram-api", new Date(), attemptStartedAt),
  );
  if (vanishTimerOf(chatId)) {
    const body = (await res.json().catch(() => null)) as { result?: unknown } | null;
    noteBotSend("sendMessage", chatId, body?.result);
  }
}

/**
 * Send an HTML message to every admin via the Bot API. Returns how many got it
 * on the first try; a temporary failure (network, 429, 5xx) is retried in the
 * background so a request is never lost to a Telegram hiccup.
 */
export async function notifyAdmins(
  text: string,
  replyMarkup?: unknown,
  perm: StaffPerm = "leads",
): Promise<number> {
  return (await notifyAdminsQueued(text, replyMarkup, perm)).sent;
}

// Raw delivery errors can contain recipient identifiers. Reuse the provider
// classification without trusting fields from arbitrary thrown objects.
function inquiryDeliveryCategory(error: unknown) {
  if (error instanceof ConfirmedBotBlock) return "blocked";
  if (error instanceof SendError) {
    return classifyDeliveryFailure(
      error.status,
      typeof error.description === "string" ? error.description : "",
    );
  }
  return "temporary";
}

/** Like notifyAdmins, also counting managers whose copy is queued for a retry. */
export async function notifyAdminsQueued(
  text: string,
  replyMarkup?: unknown,
  // Who can act on the card: a card whose buttons need "placement" goes to
  // those who hold it, not to everyone who reads requests.
  perm: StaffPerm = "leads",
): Promise<{ sent: number; queued: number }> {
  const ids = adminIdsWith(perm);
  if (!process.env.BOT_TOKEN?.trim() || ids.length === 0) return { sent: 0, queued: 0 };
  const results = await Promise.allSettled(
    ids.map((chatId) => sendMessage(chatId, text, replyMarkup)),
  );
  let queued = 0;
  results.forEach((r, i) => {
    if (r.status === "fulfilled") return;
    const chatId = ids[i];
    console.error("[inquiry]", inquiryDeliveryCategory(r.reason));
    const scheduled = retryInBackground(
      () => sendMessage(chatId, text, replyMarkup),
      r.reason,
      (e) => reportError("notify-admin", e),
    );
    if (scheduled) queued++;
  });
  return { sent: results.filter((r) => r.status === "fulfilled").length, queued };
}

// ---- messages to the guest ----

/** What the guest is told in the bot chat, in the language of their request. */
export const CLIENT_TEXT = {
  received: {
    ru: "✦ Заявка принята. Всё строго конфиденциально.\nПеренести дату или отменить заявку можно в «Мои заявки».",
    en: "✦ Your request has been received. Everything stays strictly confidential.\nYou can change the date or cancel in My requests.",
    ar: "✦ تم استلام طلبك. كل شيء يبقى في سرية تامة.\nيمكنك تغيير الموعد أو إلغاء الطلب من «طلباتي».",
  },
  price_requested: {
    ru: "✦ Запрос стоимости у менеджера. Это бесплатно и ни к чему не обязывает: менеджер уточнит свободное время и назовёт точную стоимость.",
    en: "✦ Your rate request is with the manager. It is free and commits you to nothing: the manager will check availability and quote the exact rate.",
    ar: "✦ وصل استفسارك عن السعر إلى المدير. الاستفسار مجاني ولا يُلزمك بشيء: سيتحقق المدير من التوفر ويخبرك بالسعر الدقيق.",
  },
  in_progress: {
    ru: "✦ Консьерж уже занимается вашим запросом и скоро свяжется с вами.",
    en: "✦ The concierge is now handling your request and will be in touch shortly.",
    ar: "✦ يعمل الكونسيرج الآن على طلبك وسيتواصل معك قريبًا.",
  },
  // Closed without a meeting: a guest who is still interested, not a lost one.
  lost: {
    ru: "✦ В этот раз не получилось договориться. Если захотите, консьерж подберёт другую модель или другую дату: загляните в каталог или просто напишите.",
    en: "✦ It did not work out this time. If you like, the concierge will suggest another model or another date: browse the catalogue or just write to us.",
    ar: "✦ لم يتم الاتفاق هذه المرة. إذا رغبت، سيقترح الكونسيرج عارضة أخرى أو موعداً آخر: تصفح الكتالوج أو راسلنا فحسب.",
  },
  closed: {
    ru: "✦ Запрос закрыт. Если понадобится продолжить, просто напишите консьержу снова.",
    en: "✦ Your request is now closed. If you need anything else, just message the concierge again.",
    ar: "✦ تم إغلاق طلبك الآن. إذا احتجت إلى أي شيء آخر، راسل الكونسيرج مجددًا.",
  },
} as const;

/**
 * The language of a guest-facing bot message: Russian by default, Arabic and
 * English when the request (or Telegram) says so. Tolerates region tags
 * ("ar-SA", "en-US") and case, which Telegram's language_code may carry.
 */
export function guestLocale(locale?: string | null): "ru" | "en" | "ar" {
  const l = String(locale ?? "")
    .trim()
    .toLowerCase();
  if (!l || l.startsWith("ru")) return "ru";
  return l.startsWith("ar") ? "ar" : "en";
}

export function clientText(kind: keyof typeof CLIENT_TEXT, locale?: string | null): string {
  const lang = guestLocale(locale);
  // The owner may rewrite the Russian text in the admin («Автосообщения»).
  return autoTextOverride(kind, lang) ?? CLIENT_TEXT[kind][lang];
}

/**
 * A request status update for the guest: the status text, which request it is
 * about (a guest may have several) and a button to all their requests.
 */
export function leadStatusMessage(
  kind: keyof typeof CLIENT_TEXT,
  lead: { profile_name?: string | null; city?: string | null; locale?: string | null },
  appUrl = "",
): { text: string; replyMarkup?: InlineKeyboardMarkup } {
  const locale = guestLocale(lead.locale);
  const about = [lead.profile_name?.trim(), lead.city?.trim() && cityName(lead.city.trim(), locale)]
    .filter(Boolean)
    .join(" · ");
  const label = { ru: "Запрос", en: "Request", ar: "الطلب" }[locale];
  const text = about
    ? `${clientText(kind, locale)}\n\n<i>${label}: ${escapeHtml(about)}</i>`
    : clientText(kind, locale);
  if (!appUrl) return { text };
  const button = { ru: "✦ Мои заявки", en: "✦ My requests", ar: "✦ طلباتي" }[locale];
  const rows: InlineKeyboardMarkup["inline_keyboard"] = [
    [{ text: button, web_app: { url: `${appUrl}/me` } }],
  ];
  if (kind === "lost") {
    const browse = { ru: "Подобрать другую", en: "Find another", ar: "اختر أخرى" }[locale];
    rows.unshift([{ text: browse, web_app: { url: `${appUrl}/profiles` } }]);
  }
  return { text, replyMarkup: { inline_keyboard: rows } };
}

/**
 * Message the guest in the bot chat. Best effort: a guest who never started the
 * bot cannot be messaged, and that must never fail the request itself.
 */
export async function notifyClient(
  chatId: number,
  text: string,
  replyMarkup?: unknown,
): Promise<boolean> {
  try {
    await sendMessage(chatId, text, replyMarkup);
    await logBotMessage(chatId, text);
    return true;
  } catch (e) {
    console.warn("[inquiry] guest notification skipped:", inquiryDeliveryCategory(e));
    if (e instanceof ConfirmedBotBlock) {
      await logBotMessage(chatId, text, false);
      return false;
    }
    // 403 (the guest stopped the bot) and 400 (never started it) are the
    // guest's choice, not a server error: no retries and no owner alert.
    const status = e instanceof SendError ? e.status : undefined;
    if (status === 403 || status === 400) {
      // sendMessage already recorded the exact per-bot Telegram result.
      await logBotMessage(chatId, text, false);
      return false;
    }
    retryInBackground(
      () => sendMessage(chatId, text, replyMarkup).then(() => logBotMessage(chatId, text)),
      e,
      (retryError) => reportError("notify-client", retryError),
    );
    await logBotMessage(chatId, text, false);
    return false;
  }
}

/** "In progress" right after "we've got your request" is a second identical ping. */
export const ACK_QUIET_MS = 3 * 60 * 60 * 1000;
export function justAcknowledged(createdAt: string | Date | null | undefined, now = Date.now()) {
  if (!createdAt) return false;
  const at = new Date(createdAt).getTime();
  return Number.isFinite(at) && now - at < ACK_QUIET_MS;
}

/**
 * Change a lead's status from any admin surface (bot card, bot menu, admin
 * panel). Telegram guests receive one update for every real status transition
 * when they have opted into request notifications, except "in progress" within
 * hours of the request: they were just told a manager has it.
 */
export async function changeLeadStatus(
  id: string,
  status: LeadStatus,
  actor?: string,
  outcome: LeadOutcome = "done",
): Promise<void> {
  const before = await getLeadById(id);
  const changed = (await updateLeadStatus(id, status, outcome)) && !!before;
  if (changed) {
    await recordLeadStatus(id, status, actor);
    await recordLeadStatusEvent(id, status, actor);
  }
  if (
    changed &&
    before?.tg_user_id &&
    !(status === "in_progress" && justAcknowledged(before.created_at)) &&
    (await wantsStatusUpdates(Number(before.tg_user_id)))
  ) {
    const kind =
      status === "in_progress"
        ? "in_progress"
        : status === "closed"
          ? outcome === "lost"
            ? "lost"
            : "closed"
          : "received";
    await refreshAutoTexts();
    const msg = leadStatusMessage(kind, before, webAppUrl());
    await notifyClient(Number(before.tg_user_id), msg.text, msg.replyMarkup);
  }
  // A closed request: invite the guest to leave a (moderated) review, once.
  if (changed && before && status === "closed" && outcome === "done") {
    await requestReview(before);
    // Loyalty: one more fulfilled request; thank the friend who recommended us.
    try {
      const { referrer } = await countFulfilled(before);
      if (referrer) await notifyClient(referrer, referralText("thanks", before.locale));
    } catch (e) {
      console.error("[loyalty] could not count the request:", e);
    }
  }
}

export type DeliveryResult = {
  ok: boolean;
  stored: boolean;
  notified: number;
  duplicate?: boolean;
  /** Managers whose copy failed now but is queued for a background retry. */
  queued?: number;
  /** The stored request (server-side only: never sent to the browser). */
  leadId?: string;
};

const recentIdempotency = new Map<string, number>();
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

export type InquiryTimelineEntry = {
  status: LeadStatus;
  createdAt: string;
};

/** Read-only status history for a request; contains no contact information. */
export async function getInquiryTimeline(id: string): Promise<InquiryTimelineEntry[]> {
  if (!dbAvailable()) return [];
  try {
    const { ensureAnalyticsSchema } = await import("./analytics");
    const { sql } = await import("./db");
    await ensureAnalyticsSchema();
    return await sql()<InquiryTimelineEntry[]>`
      SELECT status, created_at AS "createdAt"
      FROM lead_status_log
      WHERE lead_id = ${id}
      ORDER BY created_at ASC, id ASC`;
  } catch (e) {
    console.error(
      "[inquiry] status timeline unavailable:",
      e instanceof Error ? e.message : "unknown error",
    );
    return [];
  }
}

/** Timeline visible to the signed-in owner of a Telegram request only. */
export async function getInquiryTimelineForUser(
  id: string,
  tgUserId: number,
): Promise<InquiryTimelineEntry[]> {
  if (!dbAvailable()) return [];
  try {
    const { ensureAnalyticsSchema } = await import("./analytics");
    const { sql } = await import("./db");
    await ensureAnalyticsSchema();
    const [owned] = await sql()<{ id: string }[]>`
      SELECT id FROM leads WHERE id = ${id} AND tg_user_id = ${tgUserId} LIMIT 1`;
    if (!owned) return [];
    return await sql()<InquiryTimelineEntry[]>`
      SELECT status, created_at AS "createdAt"
      FROM lead_status_log
      WHERE lead_id = ${id}
      ORDER BY created_at ASC, id ASC`;
  } catch (e) {
    console.error(
      "[inquiry] owner timeline unavailable:",
      e instanceof Error ? e.message : "unknown error",
    );
    return [];
  }
}

/**
 * Store the lead (when a DB is configured) and notify admins. `ok` is true only
 * if the lead reached at least one place a human will see it.
 */
export async function deliverInquiry(
  d: Inquiry,
  from?: InquirySender,
  source?: string,
): Promise<DeliveryResult> {
  d = { ...d, idempotencyKey: d.idempotencyKey ?? inquiryIdempotencyKey(d, from?.id) };
  if (d.idempotencyKey) {
    const now = Date.now();
    for (const [key, expiresAt] of recentIdempotency) {
      if (expiresAt <= now) recentIdempotency.delete(key);
    }
    if (recentIdempotency.has(d.idempotencyKey))
      return { ok: true, stored: true, notified: 0, duplicate: true };
  }
  // Placeholder profiles (DB empty) carry non-UUID ids like "p1" which would
  // violate the FK — keep the readable name but drop the id in that case.
  const profileId = d.profileId && UUID_RE.test(d.profileId) ? d.profileId : null;

  let stored = false;
  let leadId: string | null = null;
  if (dbAvailable()) {
    const insert = (profile_id: string | null) =>
      insertLeadIdempotent({
        profile_id,
        profile_name: d.profileName ?? null,
        name: d.name,
        city: d.city,
        date: d.date ?? null,
        duration: d.duration ?? null,
        language: d.language ?? null,
        method: d.method,
        contact: d.contact,
        notes: d.notes ?? null,
        intent_brief: normalizeConciergeBrief(d.brief),
        idempotency_key: d.idempotencyKey,
        locale: d.locale,
        tg_user_id: from?.id ?? null,
        tg_username: from?.username ?? null,
      });
    try {
      try {
        const result = await insert(profileId);
        leadId = result.id;
        if (!result.created) {
          recentIdempotency.set(d.idempotencyKey!, Date.now() + IDEMPOTENCY_TTL_MS);
          return { ok: true, stored: true, notified: 0, duplicate: true };
        }
      } catch (e) {
        // The profile was deleted while the guest filled in the form (FK
        // violation): keep the request, it still carries the profile's name.
        if (!profileId || (e as { code?: string }).code !== "23503") throw e;
        const result = await insert(null);
        leadId = result.id;
        if (!result.created) {
          recentIdempotency.set(d.idempotencyKey!, Date.now() + IDEMPOTENCY_TTL_MS);
          return { ok: true, stored: true, notified: 0, duplicate: true };
        }
      }
      stored = true;
      // The initial state is part of the same timeline as later admin
      // transitions. This is best effort so storage/notification semantics do
      // not change if the analytics table is temporarily unavailable.
      await recordLeadStatus(leadId, "new");
    } catch (e) {
      console.error(
        "[inquiry] insertLead failed:",
        e instanceof Error ? e.message : "unknown error",
      );
      // Requests now live only in the Telegram card: managers must know the
      // database is failing before the next guest's request is lost too.
      reportError("insert-lead", e);
    }
    // Client base: attach the request to the guest's card (best effort).
    if (leadId) await linkNewLead(leadId, from?.id ? (from as TgProfile) : undefined);
  }

  // Club members are handled first: flag them at the top of the admin card.
  // A client on the agency's stop list is flagged above everything else.
  const stop = await stoplistEntry(from?.id);
  // Risk signals: the same person behind a new account or the website, a
  // burst of requests, a guest who vanished before (src/server/lead-risk.ts).
  const risk = await leadRiskCheck({
    leadId,
    tgUserId: from?.id,
    method: d.method,
    contact: d.contact,
    selfStoplisted: !!stop,
  });
  const badge =
    [
      stop ? stoplistBadge(stop) : null,
      risk.block,
      await memberBadge(from?.id),
      await loyaltyBadge(from?.id),
    ]
      .filter(Boolean)
      .join("\n") || null;
  // The model is booked that day or away: free alternatives in the same city
  // go into the card so the manager offers one in the first reply.
  const state = await requestedProfileState(d.profileId, d.date).catch((e) => {
    console.error("[inquiry] alternatives failed:", e instanceof Error ? e.message : e);
    return null;
  });
  const cardKeyboard = (id: string) => {
    const kb = leadKeyboard(
      id,
      "new",
      clientChatUrl({ tg_username: from?.username, method: d.method, contact: d.contact }),
      !!from?.id,
    );
    const rows = [...kb.inline_keyboard];
    // The guest wrote from Telegram: the manager sends them the alternatives in one tap.
    if (state?.alternatives.length && from?.id) rows.push(offerRow(id));
    // Same contact as a listed client: list this account too, in one tap.
    if (risk.facts.stoplistedId && from?.id)
      rows.push(riskStopRow(from.id, risk.facts.stoplistedId));
    return { inline_keyboard: rows };
  };
  const card = [
    badge,
    formatInquiry(d, from, source),
    state ? `\n${formatAlternatives(state)}` : null,
  ]
    .filter(Boolean)
    .join("\n");
  const { sent: notified, queued } = await notifyAdminsQueued(
    card,
    leadId ? cardKeyboard(leadId) : undefined,
  );
  // A copy queued for a background retry will reach the managers: telling the
  // guest "failed" would make them resend and the managers get duplicates.
  const accepted = stored || notified > 0 || queued > 0;
  if (!accepted) {
    console.error(
      "[inquiry] lead was NOT delivered: no DATABASE_URL/insert failed and no admin " +
        "notified (check BOT_TOKEN and ADMIN_IDS).",
    );
  }
  if (d.idempotencyKey && accepted)
    recentIdempotency.set(d.idempotencyKey, Date.now() + IDEMPOTENCY_TTL_MS);
  // The model's own agent answers for her or asks her (src/bot/model-agent.ts).
  if (leadId && profileId) {
    await queueAgentForLead(leadId, profileId)
      .then((queued) => queued && kickAgent())
      .catch((e) => console.error("[inquiry] model agent:", e instanceof Error ? e.message : e));
  }
  return {
    ok: accepted,
    stored,
    notified,
    ...(queued ? { queued } : {}),
    ...(leadId ? { leadId } : {}),
  };
}

// ---- rate limiting (per process, fixed window) ----

export const MAX_TRACKED_SUBMISSION_KEYS = 5_000;

/** Returns false when `key` exceeded 5 submissions in a 10-minute window. */
export const allowSubmission = fixedWindowLimiter({
  windowMs: 10 * 60 * 1000,
  max: 5,
  maxKeys: MAX_TRACKED_SUBMISSION_KEYS,
});

/** Local fast path plus an atomic Postgres window shared by all instances. */
export async function allowSubmissionDistributed(key: string): Promise<boolean> {
  if (!allowSubmission(key)) return false;
  return allowDistributedRateLimit("submission", key, { windowMs: 10 * 60 * 1000, max: 5 });
}
