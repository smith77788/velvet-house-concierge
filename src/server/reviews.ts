import { adminIdsWith } from "./telegram-auth";
import { escapeHtml } from "./html";
import { dbAvailable, ensureSchema, sql, type DBLead } from "./db";
import { quietBody } from "./quiet";
import { autoMessageEnabled, autoTextOverride, refreshAutoTexts } from "./auto-messages";

// Verified guest reviews. Only a guest whose request was closed by the agency
// is invited (in the bot chat they sent the request from), so every review
// belongs to a real request. Nothing is shown publicly before a manager
// approves it, and the text is stripped of links and contact details.

export type ReviewStatus = "pending" | "approved" | "rejected";

export type DBReview = {
  id: string;
  lead_id: string | null;
  profile_id: string | null;
  profile_name: string | null;
  tg_user_id: number | null;
  author: string;
  rating: number;
  text: string;
  status: ReviewStatus;
  prompt_message_id: number | null;
  locale: string;
  created_at: string;
};

/** A review as shown on the site: no ids of the guest, only a short signature. */
export type PublicReview = {
  id: string;
  author: string;
  rating: number;
  text: string;
  profileId: string | null;
  profileName: string | null;
  createdAt: string;
};

const MAX_TEXT = 800;

let _ready: Promise<void> | null = null;

export function ensureReviewSchema(): Promise<void> {
  if (!_ready) {
    _ready = (async () => {
      await ensureSchema();
      const s = sql();
      await s`
        CREATE TABLE IF NOT EXISTS reviews (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          lead_id UUID UNIQUE,
          profile_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
          profile_name TEXT,
          tg_user_id BIGINT,
          author TEXT NOT NULL DEFAULT '',
          rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
          text TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending',
          prompt_message_id BIGINT,
          locale TEXT NOT NULL DEFAULT 'ru',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS review_requested_at TIMESTAMPTZ`;
      await s`CREATE INDEX IF NOT EXISTS idx_reviews_status ON reviews(status, created_at DESC)`;
    })().catch((e) => {
      _ready = null;
      throw e;
    });
  }
  return _ready;
}

// ---------- pure helpers ----------

/** "Иван Петров" → "Иван П."; empty → "Гость" / "Guest". */
export function signature(first?: string | null, last?: string | null, locale = "ru"): string {
  const f = (first ?? "").trim().split(/\s+/)[0]?.slice(0, 30) ?? "";
  const l = (last ?? "").trim();
  if (!f) return locale === "ru" ? "Гость" : "Guest";
  return l ? `${f} ${l[0].toUpperCase()}.` : f;
}

/**
 * Clean review text: no links, @handles, phone numbers or e-mails (a review
 * must not advertise or expose anyone), collapsed whitespace, length cap.
 */
export function cleanReviewText(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+|www\.\S+|t\.me\/\S+/gi, "")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "")
    .replace(/@\w{3,}/g, "")
    .replace(/\+?\d[\d\s()-]{7,}\d/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_TEXT);
}

export const stars = (n: number) => "★".repeat(n) + "☆".repeat(Math.max(0, 5 - n));

const esc = escapeHtml;

export const REVIEW_TEXT = {
  invite: {
    ru: "✦ Спасибо, что выбрали нас.\nКак всё прошло? Оцените, пожалуйста: отзыв появится на сайте только после проверки, без ваших контактов.",
    en: "✦ Thank you for choosing us.\nHow was everything? Please rate it: the review appears on the site only after moderation, without your contact details.",
    ar: "✦ شكرًا لاختيارك لنا.\nكيف كانت التجربة؟ قيّمها من فضلك: يظهر التقييم على الموقع بعد المراجعة فقط ومن دون بيانات التواصل الخاصة بك.",
  },
  later: { ru: "Не сейчас", en: "Not now", ar: "ليس الآن" },
  skipped: {
    ru: "Хорошо, не будем беспокоить. Спасибо!",
    en: "Of course, we won't bother you. Thank you!",
    ar: "حسنًا، لن نزعجك. شكرًا لك!",
  },
  askText: {
    ru: "Спасибо за оценку! Если хотите, напишите пару слов ответом на это сообщение.",
    en: "Thank you for the rating! If you like, reply to this message with a few words.",
    ar: "شكرًا على التقييم! إن أردت، اكتب بضع كلمات ردًا على هذه الرسالة.",
  },
  thanks: {
    ru: "Спасибо! Отзыв появится на сайте после проверки.",
    en: "Thank you! Your review will appear on the site after moderation.",
    ar: "شكرًا لك! سيظهر تقييمك على الموقع بعد المراجعة.",
  },
} as const;

export const reviewText = (k: keyof typeof REVIEW_TEXT, locale?: string | null) =>
  locale === "ru" || !locale
    ? REVIEW_TEXT[k].ru
    : locale.startsWith("ar")
      ? REVIEW_TEXT[k].ar
      : REVIEW_TEXT[k].en;

export function inviteKeyboard(leadId: string, locale?: string | null) {
  return {
    inline_keyboard: [
      [1, 2, 3, 4, 5].map((n) => ({ text: `${n}★`, callback_data: `rv:${n}:${leadId}` })),
      [{ text: reviewText("later", locale), callback_data: `rv:0:${leadId}` }],
    ],
  };
}

export function moderationKeyboard(reviewId: string, status: ReviewStatus = "pending") {
  const btn = (text: string, to: string) => ({ text, callback_data: `rvm:${to}:${reviewId}` });
  return {
    inline_keyboard: [
      status === "approved"
        ? [btn("🙈 Снять с сайта", "r")]
        : status === "rejected"
          ? [btn("✅ Опубликовать", "a")]
          : [btn("✅ Опубликовать", "a"), btn("✖️ Отклонить", "r")],
    ],
  };
}

export function moderationCard(r: Pick<DBReview, "author" | "rating" | "text" | "profile_name">) {
  return [
    "⭐ <b>Новый отзыв</b> (ждёт проверки)",
    "",
    r.profile_name ? `Анкета: <b>${esc(r.profile_name)}</b>` : null,
    `Оценка: ${stars(r.rating)}`,
    `Автор: ${esc(r.author)}`,
    r.text ? `\n${esc(r.text)}` : "\n<i>без текста</i>",
  ]
    .filter((x) => x !== null)
    .join("\n");
}

// ---------- Bot API ----------

async function botCall(method: string, body: Record<string, unknown>) {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) throw new Error("BOT_TOKEN not set");
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(quietBody(method, body)),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => null)) as {
    ok?: boolean;
    result?: { message_id?: number };
    description?: string;
  } | null;
  if (!res.ok || !json?.ok) {
    throw new Error(`${method} failed: ${json?.description ?? `HTTP ${res.status}`}`);
  }
  return json.result;
}

/** Send the moderation card to every admin. Best effort. */
export async function notifyModerators(r: DBReview): Promise<void> {
  await Promise.allSettled(
    adminIdsWith("moderation").map((chatId) =>
      botCall("sendMessage", {
        chat_id: chatId,
        text: moderationCard(r),
        parse_mode: "HTML",
        reply_markup: moderationKeyboard(r.id, r.status),
      }),
    ),
  );
}

// ---------- flow ----------

/**
 * Invite the guest of a closed request to rate it, once per request. Only
 * requests sent from Telegram can be invited (the bot needs their chat).
 */
export async function requestReview(lead: DBLead): Promise<boolean> {
  if (!lead.tg_user_id || !dbAvailable() || !process.env.BOT_TOKEN?.trim()) return false;
  try {
    // The owner may switch the invitation off or reword it («Автоответы»).
    if (!(await autoMessageEnabled("review_request"))) return false;
    await refreshAutoTexts();
    await ensureReviewSchema();
    const s = sql();
    // Claim the invitation atomically so two admins closing at once send one.
    const claimed = await s`
      UPDATE leads SET review_requested_at = now()
      WHERE id = ${lead.id} AND review_requested_at IS NULL
      RETURNING id`;
    if (!claimed.length) return false;
    await botCall("sendMessage", {
      chat_id: Number(lead.tg_user_id),
      // Sent as plain text: the owner's wording goes out exactly as typed.
      text:
        autoTextOverride(
          "review_invite",
          !lead.locale || lead.locale === "ru" ? "ru" : "en",
          false,
        ) ?? reviewText("invite", lead.locale),
      reply_markup: inviteKeyboard(lead.id, lead.locale),
    });
    return true;
  } catch (e) {
    console.warn("[reviews] invitation skipped:", (e as Error).message);
    return false;
  }
}

export async function getReviewById(id: string): Promise<DBReview | null> {
  await ensureReviewSchema();
  const [row] = await sql()<DBReview[]>`SELECT * FROM reviews WHERE id = ${id} LIMIT 1`;
  return row ?? null;
}

/** Create or update the rating of a request's review (back to moderation). */
export async function saveRating(lead: DBLead, rating: number, author: string): Promise<DBReview> {
  await ensureReviewSchema();
  const [row] = await sql()<DBReview[]>`
    INSERT INTO reviews ${sql()({
      lead_id: lead.id,
      profile_id: lead.profile_id,
      profile_name: lead.profile_name,
      tg_user_id: lead.tg_user_id,
      author,
      rating,
      locale: lead.locale || "ru",
    })}
    ON CONFLICT (lead_id) DO UPDATE
      SET rating = EXCLUDED.rating, author = EXCLUDED.author, status = 'pending'
    RETURNING *`;
  return row;
}

export async function setPromptMessage(id: string, messageId: number): Promise<void> {
  await ensureReviewSchema();
  await sql()`UPDATE reviews SET prompt_message_id = ${messageId} WHERE id = ${id}`;
}

/** The review a guest is writing text for (they replied to our prompt). */
export async function findByPrompt(
  tgUserId: number,
  promptMessageId: number,
): Promise<DBReview | null> {
  await ensureReviewSchema();
  const [row] = await sql()<DBReview[]>`
    SELECT * FROM reviews
    WHERE tg_user_id = ${tgUserId} AND prompt_message_id = ${promptMessageId}
    LIMIT 1`;
  return row ?? null;
}

export async function saveReviewText(id: string, text: string): Promise<DBReview | null> {
  await ensureReviewSchema();
  const [row] = await sql()<DBReview[]>`
    UPDATE reviews SET text = ${cleanReviewText(text)}, status = 'pending'
    WHERE id = ${id} RETURNING *`;
  return row ?? null;
}

export async function setReviewStatus(id: string, status: ReviewStatus): Promise<void> {
  await ensureReviewSchema();
  await sql()`UPDATE reviews SET status = ${status} WHERE id = ${id}`;
}

export async function deleteReview(id: string): Promise<void> {
  await ensureReviewSchema();
  await sql()`DELETE FROM reviews WHERE id = ${id}`;
}

export async function listReviews(status?: ReviewStatus, limit = 100): Promise<DBReview[]> {
  await ensureReviewSchema();
  const s = sql();
  return status
    ? await s<DBReview[]>`
        SELECT * FROM reviews WHERE status = ${status} ORDER BY created_at DESC LIMIT ${limit}`
    : await s<DBReview[]>`SELECT * FROM reviews ORDER BY created_at DESC LIMIT ${limit}`;
}

export function toPublic(r: DBReview): PublicReview {
  return {
    id: r.id,
    author: r.author,
    rating: r.rating,
    text: r.text,
    profileId: r.profile_id,
    profileName: r.profile_name,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

/** Approved reviews, newest first: of one profile, or of the whole agency. */
export async function listApproved(profileId?: string, limit = 30): Promise<PublicReview[]> {
  if (!dbAvailable()) return [];
  await ensureReviewSchema();
  const s = sql();
  const rows = profileId
    ? await s<DBReview[]>`
        SELECT * FROM reviews WHERE status = 'approved' AND profile_id = ${profileId}
        ORDER BY created_at DESC LIMIT ${limit}`
    : await s<DBReview[]>`
        SELECT * FROM reviews WHERE status = 'approved'
        ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map(toPublic);
}
