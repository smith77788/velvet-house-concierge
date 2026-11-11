import crypto from "node:crypto";
import { dbAvailable, sql } from "./db";
import {
  ALL_CITIES,
  ensureClubSchema,
  extendAccess,
  getPlan,
  logAccess,
  type AccessScope,
  type ClubPlan,
} from "./club";

// Anonymous gifts of closed-catalogue access.
//
// A gift is access bought in Stars for someone else. The buyer gets a
// one-time link (t.me/<bot>?start=g_<code>) to forward anywhere. Neither side
// learns the other's name from us: the buyer is told only that the gift was
// opened, the recipient only that someone gave it.
//
// Free guest passes were removed for good (free access was being abused).
// Old pass rows stay in club_gifts with kind 'pass' for history only: their
// links open nothing, and nothing can create a new one.

/** "pass" only marks old rows from the removed guest passes. */
export type GiftKind = "gift" | "pass";
export type GiftStatus = "open" | "redeemed" | "refunded";

/** A bought gift can be activated within this many days. */
export const GIFT_LINK_DAYS = 180;

// ---------- pure ----------

const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** 10 characters without look-alikes: about 49 bits, not guessable. */
export function newGiftCode(): string {
  return [...crypto.randomBytes(10)].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

export const GIFT_START_RE = /^g_([a-z2-9]{10})$/;

export const giftLink = (bot: string, code: string) => `https://t.me/${bot}?start=g_${code}`;

const SHARE_TEXT: Record<"ru" | "en" | "ar", string> = {
  ru: "🎁 Для вас подарок. Откройте ссылку, чтобы активировать (18+).",
  en: "🎁 A gift for you. Open the link to activate it (18+).",
  ar: "🎁 هدية لك. افتح الرابط لتفعيلها (‎18+‎).",
};

/** A share sheet with a neutral text: nothing in the chat preview names the agency. */
export function giftShareUrl(link: string, lang: "ru" | "en" | "ar" = "ru"): string {
  const text = SHARE_TEXT[lang];
  return `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
}

// Invoice payload: gift:<plan>:<buyer id>:<stars>. A gift always opens every city.
export type GiftPayload = { plan: ClubPlan; userId: number; stars: number };

export function encodeGiftPayload(plan: ClubPlan, userId: number, stars: number): string {
  return `gift:${plan.id}:${userId}:${stars}`;
}

export function parseGiftPayload(raw: string | undefined): GiftPayload | null {
  const m = /^gift:([a-z]+):(\d{1,20}):(\d{1,7})$/.exec(raw ?? "");
  if (!m) return null;
  const plan = getPlan(m[1]);
  const userId = Number(m[2]);
  const stars = Number(m[3]);
  if (!plan || !Number.isSafeInteger(userId) || userId <= 0 || stars <= 0) return null;
  return { plan, userId, stars };
}

export const isGiftPayload = (raw: string | undefined) => (raw ?? "").startsWith("gift:");

// ---------- storage ----------

let _ready: Promise<void> | null = null;

export function ensureGiftSchema(): Promise<void> {
  if (!_ready) {
    _ready = (async () => {
      await ensureClubSchema();
      const s = sql();
      await s`
        CREATE TABLE IF NOT EXISTS club_gifts (
          code TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          giver_id BIGINT NOT NULL,
          scope TEXT NOT NULL,
          days INT NOT NULL,
          plan TEXT,
          stars INT,
          charge_id TEXT UNIQUE,
          status TEXT NOT NULL DEFAULT 'open',
          redeemed_by BIGINT,
          redeemed_at TIMESTAMPTZ,
          link_expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_club_gifts_giver ON club_gifts(giver_id, kind, created_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_club_gifts_redeemed ON club_gifts(redeemed_by)`;
    })().catch((e) => {
      _ready = null;
      throw e;
    });
  }
  return _ready;
}

export type GiftRow = {
  code: string;
  kind: GiftKind;
  giver_id: number;
  scope: string;
  days: number;
  plan: string | null;
  stars: number | null;
  charge_id: string | null;
  status: GiftStatus;
  redeemed_by: number | null;
  redeemed_at: Date | null;
  link_expires_at: Date;
  created_at: Date;
};

const toGift = (r: GiftRow): GiftRow => ({
  ...r,
  giver_id: Number(r.giver_id),
  redeemed_by: r.redeemed_by === null ? null : Number(r.redeemed_by),
});

export async function getGift(code: string): Promise<GiftRow | null> {
  await ensureGiftSchema();
  const [row] = await sql()<GiftRow[]>`SELECT * FROM club_gifts WHERE code = ${code} LIMIT 1`;
  return row ? toGift(row) : null;
}

/** Store a paid gift. Idempotent on Telegram's charge id: a re-delivery returns the same code. */
export async function recordGiftPurchase(p: {
  buyerId: number;
  plan: ClubPlan;
  stars: number;
  chargeId: string;
}): Promise<{ duplicate: boolean; code: string }> {
  await ensureGiftSchema();
  const s = sql();
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = newGiftCode();
    const inserted = await s<{ code: string }[]>`
      INSERT INTO club_gifts ${s({
        code,
        kind: "gift",
        giver_id: p.buyerId,
        scope: ALL_CITIES,
        days: p.plan.days,
        plan: p.plan.id,
        stars: p.stars,
        charge_id: p.chargeId,
        link_expires_at: new Date(Date.now() + GIFT_LINK_DAYS * 86_400_000),
      })}
      ON CONFLICT DO NOTHING
      RETURNING code`;
    if (inserted.length) return { duplicate: false, code: inserted[0].code };
    const [prev] = await s<{ code: string }[]>`
      SELECT code FROM club_gifts WHERE charge_id = ${p.chargeId} LIMIT 1`;
    if (prev) return { duplicate: true, code: prev.code };
    // Otherwise the random code collided: try another one.
  }
  throw new Error("could not allocate a gift code");
}

export type RedeemResult =
  | {
      ok: true;
      scope: AccessScope;
      days: number;
      expiresAt: Date;
      giverId: number;
    }
  | {
      ok: false;
      reason: "unknown" | "used" | "expired" | "refunded" | "own" | "revoked";
    };

/** Why a gift can't be opened, or null if it can (read-only, for the offer screen). */
export function giftBlocker(
  g: GiftRow | null,
  userId: number,
  now = Date.now(),
): Exclude<RedeemResult, { ok: true }>["reason"] | null {
  if (!g) return "unknown";
  // Links of the removed guest passes open nothing.
  if (g.kind !== "gift") return "revoked";
  if (g.status === "refunded") return "refunded";
  if (g.status === "redeemed") return "used";
  if (new Date(g.link_expires_at).getTime() <= now) return "expired";
  if (g.giver_id === userId) return "own";
  return null;
}

/** Open a gift for this user, once. */
export async function redeemGift(
  code: string,
  userId: number,
  username?: string | null,
): Promise<RedeemResult> {
  await ensureGiftSchema();
  return await sql().begin(async (tx): Promise<RedeemResult> => {
    // One redemption per user at a time.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`gift-redeem:${userId}`}, 0))`;
    const [raw] = await tx<GiftRow[]>`
      SELECT * FROM club_gifts WHERE code = ${code} FOR UPDATE`;
    const g = raw ? toGift(raw) : null;
    const blocker = giftBlocker(g, userId);
    if (blocker || !g) return { ok: false, reason: blocker ?? "unknown" };
    const expiresAt = await extendAccess(tx, userId, g.scope, g.days, username);
    await logAccess(tx, {
      userId,
      scope: g.scope,
      action: "grant",
      source: "gift",
      days: g.days,
      expiresAt,
      actor: { first_name: "подарок" },
    });
    await tx`
      UPDATE club_gifts SET status = 'redeemed', redeemed_by = ${userId}, redeemed_at = now()
      WHERE code = ${code}`;
    return { ok: true, scope: g.scope, days: g.days, expiresAt, giverId: g.giver_id };
  });
}

/**
 * Telegram refunded a gift purchase. An unopened gift is cancelled; an opened
 * one stays with its recipient (the managers are told).
 */
export async function markGiftRefunded(
  chargeId: string,
): Promise<{ found: boolean; wasRedeemed: boolean; code: string | null }> {
  await ensureGiftSchema();
  // One conditional update, so a redemption landing at the same moment is
  // reported as redeemed instead of "cancelled" while the access stays open.
  const [cancelled] = await sql()<{ code: string }[]>`
    UPDATE club_gifts SET status = 'refunded'
    WHERE charge_id = ${chargeId} AND status = 'open' RETURNING code`;
  if (cancelled) return { found: true, wasRedeemed: false, code: cancelled.code };
  const [row] = await sql()<{ code: string; status: GiftStatus }[]>`
    SELECT code, status FROM club_gifts WHERE charge_id = ${chargeId} LIMIT 1`;
  if (!row) return { found: false, wasRedeemed: false, code: null };
  return { found: true, wasRedeemed: row.status === "redeemed", code: row.code };
}

export type GiftStats = {
  available: boolean;
  /** Gifts bought in the period and the Stars they brought. */
  sold: number;
  stars: number;
  /** Gifts opened in the period. */
  giftsRedeemed: number;
};

export const EMPTY_GIFT_STATS: GiftStats = {
  available: false,
  sold: 0,
  stars: 0,
  giftsRedeemed: 0,
};

/** For the last `days` Moscow calendar days, the same period the admin reports use. */
export async function giftStats(days: number): Promise<GiftStats> {
  if (!dbAvailable()) return EMPTY_GIFT_STATS;
  const s = sql();
  const tz = "Europe/Moscow";
  const [{ since }] = await s<{ since: Date }[]>`
    SELECT (((now() AT TIME ZONE ${tz})::date - (${days}::int - 1))::timestamp
      AT TIME ZONE ${tz}) AS since`;
  const [exists] = await s<{ t: boolean }[]>`
    SELECT to_regclass('public.club_gifts') IS NOT NULL AS t`;
  if (!exists?.t) return EMPTY_GIFT_STATS;
  const [r] = await s<Omit<GiftStats, "available">[]>`
    SELECT
      COUNT(*) FILTER (WHERE kind = 'gift' AND created_at >= ${since} AND status <> 'refunded')::int AS sold,
      COALESCE(SUM(stars) FILTER (WHERE kind = 'gift' AND created_at >= ${since} AND status <> 'refunded'), 0)::int AS stars,
      COUNT(*) FILTER (WHERE kind = 'gift' AND redeemed_at >= ${since})::int AS "giftsRedeemed"
    FROM club_gifts`;
  return { available: true, ...r };
}

/** The giver's gift links nobody has opened yet, newest first (to resend a lost link). */
export async function listOpenGifts(userId: number, limit = 5): Promise<GiftRow[]> {
  await ensureGiftSchema();
  const rows = await sql()<GiftRow[]>`
    SELECT * FROM club_gifts
    WHERE giver_id = ${userId} AND kind = 'gift' AND status = 'open' AND link_expires_at > now()
    ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map(toGift);
}

/**
 * Take an unopened bought gift off the table before refunding it, so nobody
 * can open it while the refund is in flight. Null when it can't be refunded.
 */
export async function claimGiftForRefund(code: string): Promise<GiftRow | null> {
  await ensureGiftSchema();
  const [row] = await sql()<GiftRow[]>`
    UPDATE club_gifts SET status = 'refunded'
    WHERE code = ${code} AND kind = 'gift' AND status = 'open' AND charge_id IS NOT NULL
    RETURNING *`;
  return row ? toGift(row) : null;
}

/** Undo claimGiftForRefund when Telegram rejected the refund. */
export async function reopenGift(code: string): Promise<void> {
  await sql()`UPDATE club_gifts SET status = 'open' WHERE code = ${code} AND status = 'refunded'`;
}

/**
 * Whether this person has never been in the closed catalogue: no club access
 * ever, and no old guest pass opened either (the welcome series asks).
 */
export async function isNewToClub(userId: number): Promise<boolean> {
  await ensureGiftSchema();
  const [had] = await sql()`
    SELECT 1 FROM club_access WHERE tg_user_id = ${userId}
    UNION ALL
    SELECT 1 FROM club_gifts WHERE redeemed_by = ${userId} AND kind = 'pass'
    LIMIT 1`;
  return !had;
}
