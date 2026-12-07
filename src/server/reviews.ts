import { adminIdsWith } from "./telegram-auth";
import { escapeHtml } from "./html";
import { dbAvailable, ensureSchema, sql, type DBLead } from "./db";
import { quietBody } from "./quiet";
import { autoMessageEnabled, autoTextOverride, refreshAutoTexts } from "./auto-messages";
import { FRESH_DAYS } from "@/lib/freshness";

// Verified guest reviews. Only a guest whose request was closed by the agency
// is invited (in the bot chat they sent the request from), so every review
// belongs to a real request. Nothing is shown publicly before a manager
// approves it, and the text is stripped of links and contact details.
// Reviews are anonymous: the guest's name is never stored or shown, a review
// is signed only as «проверенный гость» (152-ФЗ / GDPR data minimisation).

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

/** A review as shown on the site: anonymous, no ids or name of the guest. */
export type PublicReview = {
  id: string;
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
      // Older reviews kept «Иван П.» from Telegram: reviews are anonymous now.
      await s`UPDATE reviews SET author = '' WHERE author <> ''`;
    })().catch((e) => {
      _ready = null;
      throw e;
    });
  }
  return _ready;
}

// ---------- pure helpers ----------

/** How a review is signed everywhere: never the guest's name. */
export const ANONYMOUS_AUTHOR = "";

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
    ru: "✦ Спасибо, что выбрали нас.\nКак всё прошло? Оцените, пожалуйста. Отзыв анонимный: без имени, контактов и деталей встречи, на сайт он попадёт только после проверки.",
    en: "✦ Thank you for choosing us.\nHow was everything? Please rate it. The review is anonymous: no name, contacts or details of the meeting, and it appears on the site only after moderation.",
    ar: "✦ شكرًا لاختيارك لنا.\nكيف كانت التجربة؟ قيّمها من فضلك. التقييم مجهول الهوية: بلا اسم أو بيانات تواصل أو تفاصيل اللقاء، ولا يظهر على الموقع إلا بعد المراجعة.",
  },
  later: { ru: "Не сейчас", en: "Not now", ar: "ليس الآن" },
  skipped: {
    ru: "Хорошо, не будем беспокоить. Спасибо!",
    en: "Of course, we won't bother you. Thank you!",
    ar: "حسنًا، لن نزعجك. شكرًا لك!",
  },
  askText: {
    ru: "Спасибо за оценку! Если хотите, напишите пару слов ответом на это сообщение. Имён, дат и мест лучше не упоминать: отзыв публикуется анонимно.",
    en: "Thank you for the rating! If you like, reply to this message with a few words. Better leave out names, dates and places: the review is published anonymously.",
    ar: "شكرًا على التقييم! إن أردت، اكتب بضع كلمات ردًا على هذه الرسالة. يُفضّل عدم ذكر الأسماء أو التواريخ أو الأماكن: يُنشر التقييم دون اسم.",
  },
  thanks: {
    ru: "Спасибо! Отзыв появится на сайте после проверки.",
    en: "Thank you! Your review will appear on the site after moderation.",
    ar: "شكرًا لك! سيظهر تقييمك على الموقع بعد المراجعة.",
  },
} as const;

/** Right after a rating: the way back for a happy guest, an apology for an unhappy one. */
export const AFTER_RATING_TEXT = {
  again: { ru: "✦ Повторить", en: "✦ Book again", ar: "✦ احجز مجدداً" },
  watch: {
    ru: "🔔 Сообщить, когда она свободна",
    en: "🔔 Tell me when she is free",
    ar: "🔔 أبلغني عندما تكون متاحة",
  },
  watchOk: {
    ru: "Готово. Напишем, как только у неё появится свободная дата.",
    en: "Done. We will write as soon as she has a free date.",
    ar: "تم. سنكتب لك فور توفر موعد لديها.",
  },
  watchFail: {
    ru: "Не получилось сохранить. Просто напишите сюда, менеджер ответит.",
    en: "Could not save it. Just write here and a manager will answer.",
    ar: "تعذر الحفظ. اكتب هنا وسيرد المدير.",
  },
  sorry: {
    ru: "Нам жаль, что не всё прошло идеально. Мы уже передали это старшему менеджеру, он напишет вам лично и всё исправит.",
    en: "We are sorry not everything was perfect. A senior manager already knows and will write to you personally to make it right.",
    ar: "نأسف لأن الأمور لم تكن مثالية. أبلغنا المدير المسؤول وسيكتب لك شخصيًا لتصحيح ذلك.",
  },
} as const;

export const afterRatingText = (k: keyof typeof AFTER_RATING_TEXT, locale?: string | null) =>
  locale === "ru" || !locale
    ? AFTER_RATING_TEXT[k].ru
    : locale.startsWith("ar")
      ? AFTER_RATING_TEXT[k].ar
      : AFTER_RATING_TEXT[k].en;

/** A rating of 4 or 5 opens the way back; lower ones go to the managers. */
export const HAPPY_RATING = 4;

/**
 * Under a happy rating: book her again (the request form, contacts already
 * filled in) and, as a quieter option, be told when she is free. Only for a
 * profile guests can see now.
 */
export function afterRatingKeyboard(
  base: string,
  leadId: string,
  profile: { id: string; name: string } | null,
  locale?: string | null,
  opts: { watch?: boolean } = {},
) {
  if (!profile || !base.startsWith("https://")) return undefined;
  type Button =
    { text: string; web_app: { url: string } } | { text: string; callback_data: string };
  const rows: Button[][] = [
    [
      {
        text: `${afterRatingText("again", locale)} · ${profile.name}`.slice(0, 64),
        web_app: { url: `${base}/book/${profile.id}` },
      },
    ],
  ];
  if (opts.watch !== false)
    rows.push([{ text: afterRatingText("watch", locale), callback_data: `rw:${leadId}` }]);
  return { inline_keyboard: rows };
}

/** The request's profile, if guests can still see it. */
export async function liveProfileOf(
  lead: Pick<DBLead, "profile_id" | "profile_name">,
): Promise<{ id: string; name: string } | null> {
  if (!lead.profile_id || !dbAvailable()) return null;
  const [p] = await sql()<{ id: string; name: string }[]>`
    SELECT id::text, name FROM profiles
    WHERE id = ${lead.profile_id} AND status = 'published' AND NOT private
      AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND updated_at <= now()
    LIMIT 1`;
  return p ? { id: p.id, name: p.name || lead.profile_name || "" } : null;
}

/**
 * An unhappy guest is the one most likely never to come back: the managers
 * hear about it at once, with the request, so someone writes personally.
 */
export async function alertLowRating(lead: DBLead, rating: number): Promise<void> {
  const { notifyAdmins, clientChatUrl } = await import("./inquiry");
  const who = lead.tg_username
    ? `@${escapeHtml(lead.tg_username)}`
    : `${escapeHtml(lead.name || "гость")}${lead.tg_user_id ? ` (ID <code>${lead.tg_user_id}</code>)` : ""}`;
  const chat = clientChatUrl(lead);
  await notifyAdmins(
    [
      `⚠️ <b>Гость недоволен: ${stars(rating)}</b>`,
      `${who}${lead.profile_name ? ` · ${escapeHtml(lead.profile_name)}` : ""}`,
      "",
      "Напишите ему лично сегодня: извинитесь, узнайте, что пошло не так, предложите, как исправить. " +
        "Так недовольный гость чаще возвращается, чем уходит к другим.",
    ].join("\n"),
    chat ? { inline_keyboard: [[{ text: "💬 Написать гостю", url: chat }]] } : undefined,
  );
}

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

export function moderationCard(r: Pick<DBReview, "rating" | "text" | "profile_name">) {
  return [
    "⭐ <b>Новый отзыв</b> (ждёт проверки)",
    "",
    r.profile_name ? `Анкета: <b>${esc(r.profile_name)}</b>` : null,
    `Оценка: ${stars(r.rating)}`,
    "Автор: анонимно, на сайте «проверенный гость»",
    r.text ? `\n${esc(r.text)}` : "\n<i>без текста</i>",
    r.text
      ? "\n<i>Перед публикацией: в тексте нет имён, дат, адресов и узнаваемых деталей о госте или модели.</i>"
      : null,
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
        SELECT r.* FROM reviews r
        JOIN profiles p ON p.id = r.profile_id
        WHERE r.status = 'approved' AND r.profile_id = ${profileId}
          AND p.status = 'published' AND NOT p.private
          AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
          AND p.updated_at <= now()
        ORDER BY created_at DESC LIMIT ${limit}`
    : await s<DBReview[]>`
        SELECT r.* FROM reviews r
        LEFT JOIN profiles p ON p.id = r.profile_id
        WHERE r.status = 'approved'
          AND (r.profile_id IS NULL OR (
            p.status = 'published' AND NOT p.private
            AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
            AND p.updated_at <= now()
          ))
        ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map(toPublic);
}

/** Agency-wide proof for a doubting guest: real numbers only, no padding. */
export type ReviewSummary = {
  count: number;
  average: number;
  /** Latest approved reviews that have words, newest first. */
  quotes: PublicReview[];
};

export const EMPTY_SUMMARY: ReviewSummary = { count: 0, average: 0, quotes: [] };

export async function reviewSummary(quotes = 3): Promise<ReviewSummary> {
  if (!dbAvailable()) return EMPTY_SUMMARY;
  await ensureReviewSchema();
  const s = sql();
  const [agg] = await s<{ count: number; average: number | null }[]>`
    SELECT count(*)::int AS count, avg(r.rating)::float AS average
    FROM reviews r
    LEFT JOIN profiles p ON p.id = r.profile_id
    WHERE r.status = 'approved'
      AND (r.profile_id IS NULL OR (
        p.status = 'published' AND NOT p.private
        AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
        AND p.updated_at <= now()
      ))`;
  if (!agg?.count) return EMPTY_SUMMARY;
  const rows = await s<DBReview[]>`
    SELECT r.* FROM reviews r
    LEFT JOIN profiles p ON p.id = r.profile_id
    WHERE r.status = 'approved' AND length(r.text) >= 20
      AND (r.profile_id IS NULL OR (
        p.status = 'published' AND NOT p.private
        AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
        AND p.updated_at <= now()
      ))
    ORDER BY created_at DESC LIMIT ${quotes}`;
  return { count: agg.count, average: Number(agg.average ?? 0), quotes: rows.map(toPublic) };
}
