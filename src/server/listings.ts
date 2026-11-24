import { CONTENT_PROBLEM_TEXT, REACH_TEXT, type PartnerLang } from "@/lib/listing-texts";
import { EXPLICIT_RE } from "@/lib/explicit-terms";
import crypto from "node:crypto";
import { dbAvailable, ensureSchema, getSettings, sql, type OwnerKind } from "./db";

// Paid self-placement: models and partner agencies submit their own profiles
// through the bot, pay for placement and for a spot at the top in Telegram
// Stars. Safeguards, all enforced here and in src/bot/listings.ts:
//  - nothing is published without an admin's moderation;
//  - every model confirms consent from HER OWN Telegram account (an agency
//    gets a personal link for the model) and sends a document proving she is
//    18+, which only the moderator sees and which is never stored on disk;
//  - texts are non-explicit and carry no prices or contacts (contacts are
//    given in a separate private step, see src/server/model-chat.ts);
//  - any guest can report a profile; urgent reports enter a priority queue and
//    only a quorum of independent reporters can auto-quarantine it. This keeps
//    one malicious account from taking the catalogue down; the model can
//    withdraw at any time.
// Payments buy visibility of a profile in the catalogue, never a meeting or a
// service of the model.

export type PartnerKind = "model" | "agency";

/** A partner flow knows only «модель» and «агентство»; the admin's finer
 *  choices (менеджер, с нами) read as an agency there. */
export function partnerKind(kind: OwnerKind | null): PartnerKind | null {
  return kind === null ? null : kind === "model" ? "model" : "agency";
}

/** Where a self-submitted profile is in its life cycle. */
export type Moderation =
  | "awaiting_consent" // agency submitted; the model has not confirmed yet
  | "awaiting_age" // consent given; waiting for the 18+ document
  | "pending" // ready for the moderator
  | "approved" // moderator approved; waits for the placement payment
  | "rejected"
  | "withdrawn"; // the model or the owner took it down

export type ListingProductId = "place30" | "vip30" | "top1" | "top7" | "top30";

export type ListingProduct = {
  id: ListingProductId;
  kind: "place" | "top";
  days: number;
  defaultStars: number;
  title: string;
  /** Placement in the closed (paid) catalogue instead of the open one. */
  private?: boolean;
};

export const LISTING_PRODUCTS: readonly ListingProduct[] = [
  {
    id: "place30",
    kind: "place",
    days: 30,
    defaultStars: 1000,
    title: "Размещение анкеты · 30 дней",
  },
  {
    id: "vip30",
    kind: "place",
    days: 30,
    defaultStars: 2500,
    title: "Закрытый каталог · 30 дней",
    private: true,
  },
  // A cheap first try: one day at the top, to see what it brings.
  { id: "top1", kind: "top", days: 1, defaultStars: 150, title: "Место в топе · 24 часа" },
  { id: "top7", kind: "top", days: 7, defaultStars: 500, title: "Место в топе · 7 дней" },
  { id: "top30", kind: "top", days: 30, defaultStars: 1500, title: "Место в топе · 30 дней" },
];

export const LISTING_PRICE_KEYS = LISTING_PRODUCTS.map((p) => `listing_price_${p.id}`);

export const LISTING_DESCRIPTION =
  "Показ анкеты в каталоге TRUMP CURVES. Оплачивается только размещение анкеты, " +
  "не встречи и не услуги. 18+.";

export function getProduct(id: string): ListingProduct | undefined {
  return LISTING_PRODUCTS.find((p) => p.id === id);
}

/** Current price in Stars, honouring a positive integer override from /set. */
export function productPrice(p: ListingProduct, settings: Record<string, string> = {}): number {
  const raw = settings[`listing_price_${p.id}`]?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 100_000 ? n : p.defaultStars;
}

export async function listingPrices(): Promise<Record<ListingProductId, number>> {
  let settings: Record<string, string> = {};
  if (dbAvailable()) {
    try {
      settings = await getSettings();
    } catch (e) {
      console.error("[listings] getSettings failed, using default prices:", e);
    }
  }
  return Object.fromEntries(
    LISTING_PRODUCTS.map((p) => [p.id, productPrice(p, settings)]),
  ) as Record<ListingProductId, number>;
}

// ---- invoice payload ----
// lst:<product>:<profile uuid without dashes>:<payer id>:<stars>. Telegram
// limits the payload to 128 bytes; this is at most ~70.

export type ListingPayload = {
  product: ListingProduct;
  profileId: string;
  userId: number;
  stars: number;
};

export function encodeListingPayload(
  product: ListingProduct,
  profileId: string,
  userId: number,
  stars: number,
): string {
  return `lst:${product.id}:${profileId.replaceAll("-", "")}:${userId}:${stars}`;
}

export function isListingPayload(raw: string | undefined): boolean {
  return (raw ?? "").startsWith("lst:");
}

export function parseListingPayload(raw: string | undefined): ListingPayload | null {
  const m = /^lst:([a-z0-9]+):([0-9a-f]{32}):(\d{1,20}):(\d{1,7})$/.exec(raw ?? "");
  if (!m) return null;
  const product = getProduct(m[1]);
  const userId = Number(m[3]);
  const stars = Number(m[4]);
  if (!product || !Number.isSafeInteger(userId) || userId <= 0 || stars <= 0) return null;
  const h = m[2];
  const profileId = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return { product, profileId, userId, stars };
}

/** New end date: paid days are added on top of any time still left. */
export function extendUntil(current: Date | null, days: number, now = new Date()): Date {
  const from = current && current.getTime() > now.getTime() ? current : now;
  return new Date(from.getTime() + days * 86_400_000);
}

// ---- content rules ----

const PRICE_RE =
  /\d[\d\s.,]*\s*(?:₽|руб|р\.|\$|usd|€|eur|aed|дирх|т\.?\s?р|тыс|k(?!\p{L})|к(?!\p{L}))|(?:₽|\$|€)\s*\d|(?:цена|стоимость|прайс|тариф)\s*[:–—-]?\s*\d/iu;
const CONTACT_RE =
  /@[a-z0-9_]{4,}|t\.me\/|https?:\/\/|www\.|wa\.me|whats\s?app|ватсап|вотсап|телеграм\s*@|\+?\d[\d\s()-]{8,}\d/iu;
// Explicit vocabulary (shared list, incl. trade shorthand) is refused outright;
// the moderator reviews everything else.

/** Why a free text cannot be published, or null when it is fine. */
export function contentProblem(text: string, lang: PartnerLang = "ru"): string | null {
  const code = contentProblemCode(text);
  return code ? CONTENT_PROBLEM_TEXT[lang][code] : null;
}

/** The kind of problem in a free text, or null when it is fine. */
export function contentProblemCode(text: string): "explicit" | "price" | "contact" | null {
  if (EXPLICIT_RE.test(text)) return "explicit";
  if (PRICE_RE.test(text)) return "price";
  if (CONTACT_RE.test(text)) return "contact";
  return null;
}

/**
 * Why a chat message deserves a moderator's look (explicit words or prices),
 * or null. Chat messages are never blocked for this: they are delivered and
 * only flagged in the archive, where admins review them.
 */
export function chatFlag(text: string): string | null {
  if (EXPLICIT_RE.test(text)) return "откровенное";
  if (PRICE_RE.test(text)) return "цены";
  return null;
}

export const REPORT_REASONS = {
  minor: "Модели может быть меньше 18 лет",
  consent: "Это я, и я не давала согласия",
  photos: "Чужие или украденные фото",
  explicit: "Откровенный контент или цены",
  other: "Другое",
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

/** Reports that require priority handling and may trigger a quorum check. */
export const URGENT_REASONS: readonly ReportReason[] = ["minor", "consent"];

/**
 * Safety gates for user-generated reports. A single report is never enough to
 * remove a published listing: it is still visible while an admin reviews it.
 */
export const URGENT_REPORT_QUORUM = 2;
export const REPORT_WINDOW_HOURS = 24;
export const MAX_AUTO_QUARANTINES_PER_HOUR = 10;

export function newToken(): string {
  return crypto.randomBytes(12).toString("base64url");
}

// ---- storage ----

export type ListingRow = {
  id: string;
  name: string;
  age: number;
  city_slug: string;
  status: "draft" | "published";
  owner_tg_id: number | null;
  owner_kind: OwnerKind | null;
  model_tg_id: number | null;
  moderation: Moderation | null;
  consent_token: string | null;
  consent_at: Date | null;
  age_doc_file_id: string | null;
  age_verified_at: Date | null;
  listed_until: Date | null;
  top_until: Date | null;
  moderation_note: string | null;
  chat_enabled: boolean;
  /** In the closed (paid) catalogue. */
  private: boolean;
};

let _schema: Promise<void> | null = null;

export function ensureListingSchema(): Promise<void> {
  if (!_schema) {
    const s = sql();
    _schema = (async () => {
      await ensureSchema();
      // Columns on profiles stay NULL for profiles the agency adds itself.
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS owner_tg_id BIGINT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS owner_kind TEXT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS model_tg_id BIGINT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS moderation TEXT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS moderation_note TEXT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS consent_token TEXT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS consent_at TIMESTAMPTZ`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS age_doc_file_id TEXT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS age_verified_at TIMESTAMPTZ`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS age_verified_by BIGINT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS listed_until TIMESTAMPTZ`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS place_reminded_for TIMESTAMPTZ`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS top_reminded_for TIMESTAMPTZ`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS pay_reminded_at TIMESTAMPTZ`;
      // Clients may write to the owner in the anonymous chat (src/server/model-chat.ts).
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS chat_enabled BOOLEAN NOT NULL DEFAULT true`;
      await s`CREATE INDEX IF NOT EXISTS idx_profiles_owner ON profiles(owner_tg_id)`;
      await s`CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_consent_token ON profiles(consent_token)`;
      await s`
        CREATE TABLE IF NOT EXISTS partners (
          tg_user_id BIGINT PRIMARY KEY,
          tg_username TEXT,
          kind TEXT NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          terms_accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          blocked BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS listing_payments (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          profile_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
          tg_user_id BIGINT NOT NULL,
          tg_username TEXT,
          product TEXT NOT NULL,
          days INT NOT NULL,
          stars INT NOT NULL,
          charge_id TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'paid',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`ALTER TABLE listing_payments ADD COLUMN IF NOT EXISTS access_before_expires_at TIMESTAMPTZ`;
      await s`ALTER TABLE listing_payments ADD COLUMN IF NOT EXISTS access_after_expires_at TIMESTAMPTZ`;
      await s`
        CREATE TABLE IF NOT EXISTS profile_reports (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
          reporter_tg_id BIGINT,
          reason TEXT NOT NULL,
          details TEXT,
          status TEXT NOT NULL DEFAULT 'open',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE INDEX IF NOT EXISTS idx_profile_reports_profile_open
        ON profile_reports(profile_id, status, created_at DESC)
      `;
      // Telegram can redeliver a callback and users can press a report action
      // more than once. The write path below deduplicates under an advisory
      // lock; this non-unique index keeps that lookup cheap without making an
      // existing database migration fail because of historical duplicates.
      await s`
        CREATE INDEX IF NOT EXISTS idx_profile_reports_reporter_profile_reason
        ON profile_reports(profile_id, reporter_tg_id, reason, status)
      `;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

const LISTING_COLS = [
  "id",
  "name",
  "age",
  "city_slug",
  "status",
  "owner_tg_id",
  "owner_kind",
  "model_tg_id",
  "moderation",
  "consent_token",
  "consent_at",
  "age_doc_file_id",
  "age_verified_at",
  "listed_until",
  "top_until",
  "moderation_note",
  "chat_enabled",
  "private",
];

// BIGINT comes back from postgres.js as a string: compare ids as numbers.
function norm(r: ListingRow): ListingRow {
  return {
    ...r,
    owner_tg_id: r.owner_tg_id == null ? null : Number(r.owner_tg_id),
    model_tg_id: r.model_tg_id == null ? null : Number(r.model_tg_id),
  };
}

export type Partner = {
  tg_user_id: number;
  kind: PartnerKind;
  title: string;
  blocked: boolean;
};

export async function getPartner(userId: number): Promise<Partner | null> {
  await ensureListingSchema();
  const [row] = await sql()<Partner[]>`
    SELECT tg_user_id, kind, title, blocked FROM partners WHERE tg_user_id = ${userId}`;
  return row ? { ...row, tg_user_id: Number(row.tg_user_id) } : null;
}

export async function upsertPartner(p: {
  userId: number;
  username?: string | null;
  kind: PartnerKind;
  title: string;
}): Promise<void> {
  await ensureListingSchema();
  await sql()`
    INSERT INTO partners ${sql()({
      tg_user_id: p.userId,
      tg_username: p.username ?? null,
      kind: p.kind,
      title: p.title,
    })}
    ON CONFLICT (tg_user_id) DO UPDATE SET
      kind = EXCLUDED.kind,
      title = EXCLUDED.title,
      tg_username = COALESCE(EXCLUDED.tg_username, partners.tg_username)`;
}

export async function setPartnerBlocked(userId: number, blocked: boolean): Promise<void> {
  await ensureListingSchema();
  await sql()`UPDATE partners SET blocked = ${blocked} WHERE tg_user_id = ${userId}`;
}

export async function getListing(id: string): Promise<ListingRow | null> {
  await ensureListingSchema();
  const s = sql();
  const [row] = await s<ListingRow[]>`
    SELECT ${s(LISTING_COLS)} FROM profiles WHERE id = ${id} LIMIT 1`;
  return row ? norm(row) : null;
}

export async function getListingByToken(token: string): Promise<ListingRow | null> {
  await ensureListingSchema();
  const s = sql();
  const [row] = await s<ListingRow[]>`
    SELECT ${s(LISTING_COLS)} FROM profiles WHERE consent_token = ${token} LIMIT 1`;
  return row ? norm(row) : null;
}

export async function listOwnListings(userId: number): Promise<ListingRow[]> {
  await ensureListingSchema();
  const s = sql();
  const rows = await s<ListingRow[]>`
    SELECT ${s(LISTING_COLS)} FROM profiles
    WHERE owner_tg_id = ${userId} OR model_tg_id = ${userId}
    ORDER BY created_at DESC LIMIT 30`;
  return rows.map(norm);
}

export async function countOwnListings(userId: number): Promise<number> {
  await ensureListingSchema();
  const [row] = await sql()<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM profiles
    WHERE owner_tg_id = ${userId} AND moderation IS DISTINCT FROM 'withdrawn'
      AND moderation IS DISTINCT FROM 'rejected'`;
  return row?.n ?? 0;
}

export type ListingPatch = Partial<{
  moderation: Moderation;
  moderation_note: string | null;
  model_tg_id: number | null;
  consent_token: string | null;
  consent_at: Date | null;
  age_doc_file_id: string | null;
  age_verified_at: Date | null;
  age_verified_by: number | null;
  listed_until: Date | null;
  top_until: Date | null;
  top_at: Date | null;
  status: "draft" | "published";
  owner_tg_id: number | null;
  owner_kind: OwnerKind | null;
  private: boolean;
}>;

export async function patchListing(id: string, patch: ListingPatch): Promise<void> {
  await ensureListingSchema();
  const cols = Object.keys(patch);
  if (!cols.length) return;
  const s = sql();
  await s`UPDATE profiles SET ${s(patch as Record<string, unknown>, ...cols)}, updated_at = now() WHERE id = ${id}`;
}

export type RecordedListingPayment = {
  duplicate: boolean;
  listedUntil: Date | null;
  topUntil: Date | null;
};

/**
 * Store a successful payment and apply it in one transaction. Idempotent on
 * Telegram's charge id. Placement publishes an approved profile until the paid
 * date; a top spot is only shown while the profile itself is published.
 */
export async function recordListingPayment(p: {
  payload: ListingPayload;
  username?: string | null;
  stars: number;
  chargeId: string;
}): Promise<RecordedListingPayment> {
  await ensureListingSchema();
  const { product, profileId, userId } = p.payload;
  return await sql().begin(async (tx) => {
    const [cur] = await tx<{ listed_until: Date | null; top_until: Date | null }[]>`
      SELECT listed_until, top_until FROM profiles WHERE id = ${profileId} FOR UPDATE`;
    const inserted = await tx`
      INSERT INTO listing_payments ${tx({
        profile_id: profileId,
        tg_user_id: userId,
        tg_username: p.username ?? null,
        product: product.id,
        days: product.days,
        stars: p.stars,
        charge_id: p.chargeId,
        access_before_expires_at:
          product.kind === "place" ? (cur?.listed_until ?? null) : (cur?.top_until ?? null),
      })}
      ON CONFLICT (charge_id) DO NOTHING
      RETURNING id`;
    if (inserted.length === 0) return { duplicate: true, listedUntil: null, topUntil: null };

    if (!cur) return { duplicate: false, listedUntil: null, topUntil: null };
    if (product.kind === "place") {
      const until = extendUntil(cur.listed_until ? new Date(cur.listed_until) : null, product.days);
      const applied = await tx`
        UPDATE profiles SET listed_until = ${until}, status = 'published',
          -- A closed-catalogue placement moves the profile there; an open one
          -- never pulls a closed profile back into the public catalogue.
          private = private OR ${!!product.private}, updated_at = now()
        WHERE id = ${profileId} AND moderation = 'approved'
          AND moderation_note IS DISTINCT FROM 'reported'
        RETURNING id`;
      if (!applied.length) {
        // Reported or withdrawn between checkout and payment: nothing went live,
        // so the payment granted no days (a refund then takes none back) and the
        // caller hands it to a manager.
        await tx`UPDATE listing_payments SET days = 0 WHERE charge_id = ${p.chargeId}`;
        return { duplicate: false, listedUntil: null, topUntil: cur.top_until };
      }
      await tx`
        UPDATE listing_payments SET access_after_expires_at = ${until}
        WHERE charge_id = ${p.chargeId}`;
      return { duplicate: false, listedUntil: until, topUntil: cur.top_until };
    }
    const until = extendUntil(cur.top_until ? new Date(cur.top_until) : null, product.days);
    // Same top as the admin's "raise to top" (db.ts): top_until keeps it in the
    // top, top_at puts the newest raise first. Paid days add up.
    const applied = await tx`
      UPDATE profiles SET top_until = ${until}, top_at = now(), updated_at = now()
      WHERE id = ${profileId} AND status = 'published' AND moderation = 'approved'
        AND moderation_note IS DISTINCT FROM 'reported'
      RETURNING id`;
    if (!applied.length) {
      // The profile can be reported or withdrawn after checkout but before
      // Telegram delivers successful_payment. Keep the receipt auditable,
      // grant no top time, and let the bot route the case to a manager/refund.
      await tx`UPDATE listing_payments SET days = 0 WHERE charge_id = ${p.chargeId}`;
      return { duplicate: false, listedUntil: cur.listed_until, topUntil: null };
    }
    await tx`
      UPDATE listing_payments SET access_after_expires_at = ${until}
      WHERE charge_id = ${p.chargeId}`;
    return { duplicate: false, listedUntil: cur.listed_until, topUntil: until };
  });
}

export type ListingPaymentRow = {
  profile_id: string | null;
  tg_user_id: number;
  tg_username: string | null;
  product: string;
  days: number;
  stars: number;
  charge_id: string;
  access_before_expires_at?: Date | null;
  access_after_expires_at?: Date | null;
  status: "paid" | "refunded";
  created_at: Date;
};

export async function findListingPayment(chargeId: string): Promise<ListingPaymentRow | null> {
  await ensureListingSchema();
  const [row] = await sql()<ListingPaymentRow[]>`
    SELECT * FROM listing_payments WHERE charge_id = ${chargeId} LIMIT 1`;
  return row ?? null;
}

/**
 * Mark a payment refunded and take its days back. Idempotent: false when the
 * payment is unknown or already refunded.
 */
export async function markListingRefunded(chargeId: string): Promise<boolean> {
  await ensureListingSchema();
  return await sql().begin(async (tx) => {
    const [pay] = await tx<
      {
        profile_id: string | null;
        product: string;
        days: number;
        access_before_expires_at: Date | null;
        access_after_expires_at: Date | null;
        created_at: Date;
      }[]
    >`
      UPDATE listing_payments SET status = 'refunded'
      WHERE charge_id = ${chargeId} AND status = 'paid'
      RETURNING profile_id, product, days, access_before_expires_at, access_after_expires_at,
        created_at`;
    if (!pay) return false;
    if (!pay.profile_id) return true;
    if (pay.access_after_expires_at) {
      // Take back exactly the interval this payment added, never below now,
      // so refunding stacked payments in any order removes all of them.
      const granted = tx`(
        ${pay.access_after_expires_at}::timestamptz
        - GREATEST(COALESCE(${pay.access_before_expires_at}::timestamptz, ${pay.created_at}::timestamptz), ${pay.created_at}::timestamptz)
      )`;
      if (getProduct(pay.product)?.kind === "place") {
        await tx`
          UPDATE profiles SET listed_until = GREATEST(now(), listed_until - ${granted})
          WHERE id = ${pay.profile_id} AND listed_until > now()`;
      } else {
        await tx`
          UPDATE profiles SET top_until = GREATEST(now(), top_until - ${granted})
          WHERE id = ${pay.profile_id} AND top_until > now()`;
      }
      return true;
    }
    if (getProduct(pay.product)?.kind === "place") {
      await tx`
        UPDATE profiles SET listed_until = listed_until - make_interval(days => ${pay.days})
        WHERE id = ${pay.profile_id} AND listed_until IS NOT NULL`;
    } else {
      await tx`
        UPDATE profiles SET top_until = top_until - make_interval(days => ${pay.days})
        WHERE id = ${pay.profile_id} AND top_until IS NOT NULL`;
    }
    return true;
  });
}

export type ListingStats = {
  partners: number;
  pending: number;
  live: number;
  inTop: number;
  paidStars: number;
  openReports: number;
  recent: ListingPaymentRow[];
};

export async function getListingStats(): Promise<ListingStats> {
  await ensureListingSchema();
  const s = sql();
  const [pr] = await s<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM partners`;
  const [l] = await s<{ pending: number; live: number; top: number }[]>`
    SELECT
      COUNT(*) FILTER (WHERE moderation = 'pending')::int AS pending,
      COUNT(*) FILTER (WHERE owner_tg_id IS NOT NULL AND status = 'published')::int AS live,
      COUNT(*) FILTER (WHERE owner_tg_id IS NOT NULL AND status = 'published' AND top_until > now())::int AS top
    FROM profiles`;
  const [p] = await s<{ stars: number }[]>`
    SELECT COALESCE(SUM(stars), 0)::int AS stars FROM listing_payments WHERE status = 'paid'`;
  const [r] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM profile_reports WHERE status = 'open'`;
  const recent = await s<ListingPaymentRow[]>`
    SELECT * FROM listing_payments ORDER BY created_at DESC LIMIT 10`;
  return {
    partners: pr?.n ?? 0,
    pending: l?.pending ?? 0,
    live: l?.live ?? 0,
    inTop: l?.top ?? 0,
    paidStars: p?.stars ?? 0,
    openReports: r?.n ?? 0,
    recent,
  };
}

export async function listPendingListings(): Promise<ListingRow[]> {
  await ensureListingSchema();
  const s = sql();
  const rows = await s<ListingRow[]>`
    SELECT ${s(LISTING_COLS)} FROM profiles WHERE moderation = 'pending'
    ORDER BY updated_at ASC LIMIT 20`;
  return rows.map(norm);
}

export async function addReport(r: {
  profileId: string;
  reporterId: number | null;
  reason: ReportReason;
  details?: string | null;
}): Promise<string> {
  await ensureListingSchema();
  const [row] = await sql()<{ id: string }[]>`
    INSERT INTO profile_reports ${sql()({
      profile_id: r.profileId,
      reporter_tg_id: r.reporterId,
      reason: r.reason,
      details: r.details ?? null,
    })}
    RETURNING id`;
  return row.id;
}

export type ReportRecord = {
  id: string | null;
  duplicate: boolean;
  distinctUrgentReporters: number;
  autoQuarantineAllowed: boolean;
};

/**
 * Record a report atomically and calculate whether an urgent quorum exists.
 * The advisory lock serializes decisions for one profile, while the unique
 * partial index makes retries and Telegram callback redelivery harmless.
 */
export async function recordReport(r: {
  profileId: string;
  reporterId: number;
  reason: ReportReason;
  details?: string | null;
}): Promise<ReportRecord> {
  await ensureListingSchema();
  const urgent = URGENT_REASONS.includes(r.reason);
  return sql().begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${r.profileId}))`;
    const [existing] = await tx<{ id: string }[]>`
      SELECT id FROM profile_reports
      WHERE profile_id = ${r.profileId}
        AND reporter_tg_id = ${r.reporterId}
        AND reason = ${r.reason}
        AND status = 'open'
      ORDER BY created_at ASC
      LIMIT 1`;
    const duplicate = Boolean(existing);
    const [inserted] = existing
      ? [existing]
      : await tx<{ id: string }[]>`
          INSERT INTO profile_reports ${tx({
            profile_id: r.profileId,
            reporter_tg_id: r.reporterId,
            reason: r.reason,
            details: r.details ?? null,
          })}
          RETURNING id`;
    const [urgentCount] = await tx<{ n: number }[]>`
      SELECT COUNT(DISTINCT reporter_tg_id)::int AS n
      FROM profile_reports
      WHERE profile_id = ${r.profileId}
        AND status = 'open'
        AND reporter_tg_id IS NOT NULL
        AND reason IN ('minor', 'consent')
        AND created_at > now() - make_interval(hours => ${REPORT_WINDOW_HOURS})`;
    const [recentAutoQuarantines] = await tx<{ n: number }[]>`
      SELECT COUNT(DISTINCT profile_id)::int AS n
      FROM profile_reports
      WHERE status = 'open'
        AND reporter_tg_id IS NOT NULL
        AND reason IN ('minor', 'consent')
        AND created_at > now() - interval '1 hour'
      `;
    const distinctUrgentReporters = urgentCount?.n ?? 0;
    return {
      id: inserted?.id ?? null,
      duplicate,
      distinctUrgentReporters,
      autoQuarantineAllowed:
        !urgent || (recentAutoQuarantines?.n ?? 0) < MAX_AUTO_QUARANTINES_PER_HOUR,
    };
  });
}

export async function closeReports(profileId: string, status: "resolved" | "dismissed") {
  await ensureListingSchema();
  await sql()`
    UPDATE profile_reports SET status = ${status}
    WHERE profile_id = ${profileId} AND status = 'open'`;
}

/** Whether a profile has a report still waiting for a decision. */
export async function hasOpenReports(profileId: string): Promise<boolean> {
  await ensureListingSchema();
  const [row] = await sql()`
    SELECT 1 FROM profile_reports WHERE profile_id = ${profileId} AND status = 'open' LIMIT 1`;
  return !!row;
}

/** Recent reports from one user, to stop a flood of fake complaints. */
export async function reportsByUserSince(userId: number, hours: number): Promise<number> {
  await ensureListingSchema();
  const [row] = await sql()<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM profile_reports
    WHERE reporter_tg_id = ${userId} AND created_at > now() - make_interval(hours => ${hours})`;
  return row?.n ?? 0;
}

/**
 * Hide self-placed profiles whose paid placement ended. Returns them so the
 * owners can be told. Profiles added by the agency itself are never touched.
 */
export async function expireListings(): Promise<ListingRow[]> {
  await ensureListingSchema();
  const s = sql();
  const rows = await s<ListingRow[]>`
    UPDATE profiles SET status = 'draft', updated_at = now()
    WHERE owner_tg_id IS NOT NULL AND status = 'published'
      AND listed_until IS NOT NULL AND listed_until < now()
    RETURNING ${s(LISTING_COLS)}`;
  return rows.map(norm);
}

/**
 * Self-placed profiles whose placement ends within 3 days, or whose top ends
 * within a day, that were not reminded about this end date yet; and approved
 * profiles left unpaid for a day. Marks them as
 * reminded in the same statement, so a reminder goes out once per end date.
 */
export async function listingsToRemind(): Promise<{
  place: ListingRow[];
  top: ListingRow[];
  unpaid: ListingRow[];
}> {
  await ensureListingSchema();
  const s = sql();
  const place = await s<ListingRow[]>`
    UPDATE profiles SET place_reminded_for = listed_until
    WHERE owner_tg_id IS NOT NULL AND status = 'published'
      AND listed_until > now() AND listed_until < now() + interval '3 days'
      AND place_reminded_for IS DISTINCT FROM listed_until
    RETURNING ${s(LISTING_COLS)}`;
  const top = await s<ListingRow[]>`
    UPDATE profiles SET top_reminded_for = top_until
    WHERE owner_tg_id IS NOT NULL AND status = 'published'
      AND top_until > now() AND top_until < now() + interval '1 day'
      AND top_reminded_for IS DISTINCT FROM top_until
    RETURNING ${s(LISTING_COLS)}`;
  // Approved a day ago and never paid for: one nudge to finish.
  const unpaid = await s<ListingRow[]>`
    UPDATE profiles SET pay_reminded_at = now()
    WHERE owner_tg_id IS NOT NULL AND moderation = 'approved' AND status = 'draft'
      AND listed_until IS NULL AND age_verified_at < now() - interval '1 day'
      AND pay_reminded_at IS NULL
    RETURNING ${s(LISTING_COLS)}`;
  return { place: place.map(norm), top: top.map(norm), unpaid: unpaid.map(norm) };
}

/**
 * Why an admin must not publish this profile by hand, or null. Self-placed
 * profiles go live only after moderation (consent + 18+ checked), and not
 * while an urgent report is open. Profiles the agency added itself are free.
 */
export async function publishBlocker(id: string): Promise<string | null> {
  if (!dbAvailable()) return null;
  const l = await getListing(id);
  if (!l?.owner_tg_id) return null;
  if (l.moderation_note === "reported") {
    return "По анкете открыта жалоба (нет согласия или младше 18). Сначала решите её.";
  }
  if (l.moderation !== "approved") {
    return "Анкета партнёра ещё не прошла модерацию: нет проверки согласия и возраста 18+.";
  }
  return null;
}

export type OpenReport = {
  profile_id: string;
  name: string;
  age: number;
  status: "draft" | "published";
  reasons: string[];
  count: number;
  last_at: Date;
};

/** Open reports grouped by profile, newest first. */
export async function listOpenReports(): Promise<OpenReport[]> {
  await ensureListingSchema();
  const rows = await sql()<OpenReport[]>`
    SELECT r.profile_id, p.name, p.age, p.status,
      array_agg(DISTINCT r.reason) AS reasons,
      COUNT(*)::int AS count, MAX(r.created_at) AS last_at
    FROM profile_reports r JOIN profiles p ON p.id = r.profile_id
    WHERE r.status = 'open'
    GROUP BY r.profile_id, p.name, p.age, p.status
    ORDER BY MAX(r.created_at) DESC LIMIT 50`;
  return rows;
}

export type Reach = { views: number; interested: number; requests: number };

/**
 * What a placement brought in the last `days`: unique profile views, guests
 * who asked for terms or opened booking, and requests to the concierge. Counts
 * only, never who the guests are. Zeroes when analytics is not set up yet.
 */
export async function profileReach(profileId: string, days = 30): Promise<Reach> {
  const s = sql();
  try {
    const [e] = await s<{ views: number; interested: number }[]>`
      SELECT
        COUNT(DISTINCT visit) FILTER (WHERE kind = 'profile_view')::int AS views,
        COUNT(DISTINCT visit) FILTER (WHERE kind IN ('price_click', 'book_open'))::int AS interested
      FROM events
      WHERE profile_id = ${profileId}
        AND created_at > now() - make_interval(days => ${days})`;
    const [l] = await s<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM leads
      WHERE profile_id = ${profileId}
        AND created_at > now() - make_interval(days => ${days})`;
    return { views: e?.views ?? 0, interested: e?.interested ?? 0, requests: l?.n ?? 0 };
  } catch {
    return { views: 0, interested: 0, requests: 0 };
  }
}

/** "За 30 дней: 120 просмотров · 9 интересовались · 3 запроса" or null when empty. */
export function reachLine(r: Reach, days = 30, lang: PartnerLang = "ru"): string | null {
  if (!r.views && !r.interested && !r.requests) return null;
  return REACH_TEXT[lang](days, r.views, r.interested, r.requests);
}

export type PlacementReport = {
  available: boolean;
  /** Stars from placement and top bought in the period, refunds excluded. */
  stars: number;
  placePayments: number;
  topPayments: number;
  /** Profiles models and agencies started in the period. */
  submitted: number;
  /** Right now: waiting for a moderator. */
  pending: number;
  /** Right now: approved but never paid or expired, i.e. money not yet taken. */
  awaitingPayment: number;
  live: number;
  inTop: number;
  /** Requests guests sent for partner profiles in the period. */
  requests: number;
};

export const EMPTY_PLACEMENT_REPORT: PlacementReport = {
  available: false,
  stars: 0,
  placePayments: 0,
  topPayments: 0,
  submitted: 0,
  pending: 0,
  awaitingPayment: 0,
  live: 0,
  inTop: 0,
  requests: 0,
};

/** Paid self-placement for the owner's «Отчёты» tab, same period as the rest. */
export async function placementReport(days: number): Promise<PlacementReport> {
  await ensureListingSchema();
  const s = sql();
  const tz = "Europe/Moscow";
  const [{ since }] = await s<{ since: Date }[]>`
    SELECT (((now() AT TIME ZONE ${tz})::date - (${days}::int - 1))::timestamp
      AT TIME ZONE ${tz}) AS since`;
  const [p] = await s<{ stars: number; place: number; top: number }[]>`
    SELECT
      COALESCE(SUM(stars), 0)::int AS stars,
      COUNT(*) FILTER (WHERE product LIKE 'place%')::int AS place,
      COUNT(*) FILTER (WHERE product LIKE 'top%')::int AS top
    FROM listing_payments
    WHERE status = 'paid' AND created_at >= ${since}`;
  const [l] = await s<
    Omit<PlacementReport, "available" | "stars" | "placePayments" | "topPayments" | "requests">[]
  >`
    SELECT
      COUNT(*) FILTER (WHERE created_at >= ${since})::int AS submitted,
      COUNT(*) FILTER (WHERE moderation = 'pending')::int AS pending,
      COUNT(*) FILTER (WHERE moderation = 'approved' AND status <> 'published'
        AND (listed_until IS NULL OR listed_until <= now())
        AND moderation_note IS DISTINCT FROM 'reported')::int AS "awaitingPayment",
      COUNT(*) FILTER (WHERE status = 'published')::int AS live,
      COUNT(*) FILTER (WHERE status = 'published' AND top_until > now())::int AS "inTop"
    FROM profiles
    WHERE owner_tg_id IS NOT NULL`;
  let requests = 0;
  try {
    const [r] = await s<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM leads
      WHERE created_at >= ${since}
        AND profile_id IN (SELECT id FROM profiles WHERE owner_tg_id IS NOT NULL)`;
    requests = r?.n ?? 0;
  } catch {
    // No leads table yet.
  }
  return {
    available: true,
    stars: p?.stars ?? 0,
    placePayments: p?.place ?? 0,
    topPayments: p?.top ?? 0,
    ...l,
    requests,
  };
}
