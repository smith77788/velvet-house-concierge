import { randomBytes } from "node:crypto";
import type { InlineKeyboardMarkup } from "grammy/types";
import { dbAvailable, ensureSchema, sql, type DBLead } from "./db";
import { clientChatUrl, escapeHtml, guestLocale, leadKeyboard, notifyAdmins } from "./inquiry";
import { webAppUrl } from "./webapp-url";

// A guest who sent a request from the website hears nothing until a manager
// calls: no "received", no status, no reminder, no replacement offer. One
// button on the "sent" screen opens the bot with a one-time code that attaches
// the request to their Telegram, so everything the bot does for Mini App
// guests now reaches them too.

export const TRACK_PREFIX = "lt_";
export const TRACK_RE = /^lt_([A-Za-z0-9_-]{16,40})$/;
/** The code works for a week; after that the guest simply writes to us. */
export const TRACK_TTL_DAYS = 7;

let _ready: Promise<void> | null = null;

function ensureTrackSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    const s = sql();
    await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS track_token TEXT`;
    await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS track_token_at TIMESTAMPTZ`;
    await s`CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_track_token ON leads(track_token)
      WHERE track_token IS NOT NULL`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** A one-time code for a website request not yet tied to Telegram, or null. */
export async function createTrackToken(leadId: string): Promise<string | null> {
  if (!dbAvailable()) return null;
  await ensureTrackSchema();
  const token = randomBytes(12).toString("base64url");
  const rows = await sql()`
    UPDATE leads SET track_token = ${token}, track_token_at = now()
    WHERE id = ${leadId} AND tg_user_id IS NULL
    RETURNING id`;
  return rows.length ? token : null;
}

/** t.me link that opens the bot with the code, or null without a bot name. */
export function trackLink(botUsername: string | null | undefined, token: string): string | null {
  const bot = (botUsername ?? "").replace(/^@/, "").trim();
  return bot ? `https://t.me/${bot}?start=${TRACK_PREFIX}${token}` : null;
}

export type TrackResult = { status: "linked"; lead: DBLead } | { status: "unknown" };

/** Attach the request behind a code to the Telegram user who opened it. Single use. */
export async function linkTrackedLead(
  token: string,
  from: { id: number; username?: string },
  now = new Date(),
): Promise<TrackResult> {
  if (!dbAvailable()) return { status: "unknown" };
  await ensureTrackSchema();
  const [lead] = await sql()<DBLead[]>`
    UPDATE leads SET tg_user_id = ${from.id}, tg_username = ${from.username ?? null},
      track_token = NULL
    WHERE track_token = ${token} AND tg_user_id IS NULL
      AND track_token_at > ${now}::timestamptz - make_interval(days => ${TRACK_TTL_DAYS}::int)
    RETURNING *`;
  return lead ? { status: "linked", lead } : { status: "unknown" };
}

const TEXT = {
  linked: {
    ru: "✦ Готово: заявка привязана к этому чату. Сюда придут статус заявки и сообщения консьержа. Всё конфиденциально.",
    en: "✦ Done: your request is now linked to this chat. Its status and the concierge's messages will arrive here. Everything stays confidential.",
    ar: "✦ تم: أصبح طلبك مرتبطاً بهذه المحادثة. ستصلك هنا حالة الطلب ورسائل الكونسيرج. كل شيء يبقى سرياً.",
  },
  unknown: {
    ru: "Ссылка устарела или уже использована. Если нужно уточнить заявку, просто напишите сюда.",
    en: "This link has expired or was already used. To ask about your request, just write here.",
    ar: "انتهت صلاحية الرابط أو تم استخدامه. للاستفسار عن طلبك اكتب هنا فحسب.",
  },
} as const;

/** What the guest sees in the bot after opening the link. */
export function trackReply(
  result: TrackResult,
  languageCode?: string | null,
): { text: string; replyMarkup?: InlineKeyboardMarkup } {
  const lang = guestLocale(result.status === "linked" ? result.lead.locale : languageCode);
  const base = webAppUrl();
  if (result.status !== "linked") return { text: TEXT.unknown[lang] };
  const button = { ru: "✦ Мои заявки", en: "✦ My requests", ar: "✦ طلباتي" }[lang];
  return {
    text: TEXT.linked[lang],
    replyMarkup: base
      ? { inline_keyboard: [[{ text: button, web_app: { url: `${base}/me` } }]] }
      : undefined,
  };
}

/** Managers learn the website guest can now be reached in Telegram. */
export async function announceTrackedLead(lead: DBLead): Promise<void> {
  const who = lead.tg_username ? `@${escapeHtml(lead.tg_username)}` : "без username";
  await notifyAdmins(
    `🔗 Гость с сайта подключил Telegram к заявке\nИмя: <b>${escapeHtml(lead.name || "—")}</b>${
      lead.profile_name ? `\nАнкета: ${escapeHtml(lead.profile_name)}` : ""
    }\nTelegram: ${who} (<code>${lead.tg_user_id}</code>)\nТеперь статус и замена уходят ему в бот.`,
    leadKeyboard(lead.id, lead.status, clientChatUrl(lead)),
  );
}
