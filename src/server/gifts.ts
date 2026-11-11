import crypto from "node:crypto";
import { dbAvailable, getSettings, sql } from "./db";
import {
  ALL_CITIES,
  ensureClubSchema,
  extendAccess,
  getAccess,
  getPlan,
  logAccess,
  type AccessScope,
  type ClubPlan,
} from "./club";

// Anonymous gifts of closed-catalogue access, and guest passes.
//
// • A gift is access bought in Stars for someone else. The buyer gets a
//   one-time link (t.me/<bot>?start=g_<code>) to forward anywhere. Neither side
//   learns the other's name from us: the buyer is told only that the gift was
//   opened, the recipient only that someone gave it.
// • A guest pass is free: every guest with active access of their own may
//   invite a few new people a month for 48 hours, so a friend sees the closed
//   catalogue before paying. Access opened from a gift or a pass can't issue
//   passes, so invitations don't chain on without anyone paying. When the pass ends, the regular "access ended" reminder offers to
//   continue.
// Both live in one table and share one activation path.

export type GiftKind = "gift" | "pass";
export type GiftStatus = "open" | "redeemed" | "refunded";

/**
 * Guest passes are switched off by the owner (free access was being abused).
 * No new pass can be issued, and pass links handed out earlier no longer open
 * anything. The code stays so old links and reports still read correctly.
 */
export const GUEST_PASSES_ENABLED = false;

/** How long a guest pass opens the catalogue. */
export const PASS_DAYS = 2;
/** Guest passes per guest per 30 days, unless the owner sets gift_passes_per_month. */
export const DEFAULT_PASSES_PER_MONTH = 3;
/** A pass link nobody opened returns to the pool after this. */
export const PASS_LINK_DAYS = 7;
/** A bought gift can be activated within this many days. */
export const GIFT_LINK_DAYS = 180;

export const PASSES_SETTING = "gift_passes_per_month";

// ---------- pure ----------

const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** 10 characters without look-alikes: about 49 bits, not guessable. */
export function newGiftCode(): string {
  return [...crypto.randomBytes(10)].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

export const GIFT_START_RE = /^g_([a-z2-9]{10})$/;

export const giftLink = (bot: string, code: string) => `https://t.me/${bot}?start=g_${code}`;

const SHARE_TEXT: Record<"ru" | "en" | "ar", Record<GiftKind, string>> = {
  ru: {
    gift: "🎁 Для вас подарок. Откройте ссылку, чтобы активировать (18+).",
    pass: "🎟 Для вас приглашение. Откройте ссылку, чтобы активировать (18+).",
  },
  en: {
    gift: "🎁 A gift for you. Open the link to activate it (18+).",
    pass: "🎟 An invitation for you. Open the link to activate it (18+).",
  },
  ar: {
    gift: "🎁 هدية لك. افتح الرابط لتفعيلها (‎18+‎).",
    pass: "🎟 دعوة لك. افتح الرابط لتفعيلها (‎18+‎).",
  },
};

/** A share sheet with a neutral text: nothing in the chat preview names the agency. */
export function giftShareUrl(
  link: string,
  kind: GiftKind,
  lang: "ru" | "en" | "ar" = "ru",
): string {
  const text = SHARE_TEXT[lang][kind];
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

export function passesPerMonth(settings: Record<string, string>): number {
  const n = Number(settings[PASSES_SETTING]);
  return Number.isInteger(n) && n >= 0 && n <= 20 ? n : DEFAULT_PASSES_PER_MONTH;
}

/** The scope a guest pass opens: every city if the giver has it, else the giver's longest city. */
export function passScope(grants: { scope: AccessScope; expiresAt: string }[]): AccessScope | null {
  if (!grants.length) return null;
  if (grants.some((g) => g.scope === ALL_CITIES)) return ALL_CITIES;
  return [...grants].sort((a, b) => Date.parse(b.expiresAt) - Date.parse(a.expiresAt))[0].scope;
}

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

export type PassQuota = {
  total: number;
  used: number;
  left: number;
  scope: AccessScope | null;
  /** Access that came only as a gift or a pass can't be handed on. */
  blocked?: "not_paid";
};

/**
 * Whether this person's access is only handed down: they opened a gift or a
 * guest pass and never paid or got access from a manager themselves. Such
 * access can't be passed on, or one purchase would turn into an endless
 * chain of free invitations. People with no record either way (access from
 * before the logs) are not held back.
 */
export async function accessIsHandedDown(userId: number): Promise<boolean> {
  await ensureGiftSchema();
  const s = sql();
  const [row] = await s<{ handed: boolean; own: boolean }[]>`
    SELECT
      EXISTS (SELECT 1 FROM club_gifts WHERE redeemed_by = ${userId}) AS handed,
      EXISTS (SELECT 1 FROM club_payments WHERE tg_user_id = ${userId} AND status = 'paid')
        OR EXISTS (SELECT 1 FROM club_manual_orders WHERE tg_user_id = ${userId} AND status = 'paid')
        OR EXISTS (SELECT 1 FROM club_access_log WHERE tg_user_id = ${userId}
                     AND action = 'grant' AND source IN ('command', 'request')) AS own`;
  if (!row?.handed || row.own) return false;
  const [legacy] = await s<{ t: string | null }[]>`SELECT to_regclass('club_members')::text AS t`;
  if (!legacy?.t) return true;
  const [member] = await s`SELECT 1 FROM club_members WHERE tg_user_id = ${userId} LIMIT 1`;
  return !member;
}

/**
 * Passes in use over the last 30 days: activated ones, and links still open.
 * An unopened link that expired gives its pass back.
 */
export async function passQuota(userId: number): Promise<PassQuota> {
  if (!GUEST_PASSES_ENABLED) return { total: 0, used: 0, left: 0, scope: null };
  await ensureGiftSchema();
  const settings = await getSettings().catch(() => ({}) as Record<string, string>);
  const total = passesPerMonth(settings);
  const [access, handedDown] = await Promise.all([getAccess(userId), accessIsHandedDown(userId)]);
  const scope = handedDown ? null : passScope(access);
  const [row] = await sql()<{ used: number }[]>`
    SELECT COUNT(*)::int AS used FROM club_gifts
    WHERE giver_id = ${userId} AND kind = 'pass' AND created_at > now() - interval '30 days'
      AND (status = 'redeemed' OR (status = 'open' AND link_expires_at > now()))`;
  const used = row?.used ?? 0;
  return {
    total,
    used,
    left: scope ? Math.max(0, total - used) : 0,
    scope,
    ...(handedDown && passScope(access) ? { blocked: "not_paid" as const } : {}),
  };
}

/**
 * Whether this guest's pass links still work: they have access now, and of
 * their own. Checked when a pass opens, so links handed out before access
 * ended (or was refunded) and links from handed-down access don't open.
 */
export async function passGiverActive(giverId: number): Promise<boolean> {
  if (!GUEST_PASSES_ENABLED) return false;
  if (!passScope(await getAccess(giverId))) return false;
  return !(await accessIsHandedDown(giverId));
}

export type PassResult =
  | { ok: true; code: string; scope: AccessScope; left: number }
  | { ok: false; reason: "no_access" | "not_paid" | "limit" | "disabled" };

/**
 * Issue a guest pass link, if the guest has access of their own (not a gift or
 * another pass) and passes left this month.
 */
export async function createPass(userId: number): Promise<PassResult> {
  if (!GUEST_PASSES_ENABLED) return { ok: false, reason: "disabled" };
  await ensureGiftSchema();
  const settings = await getSettings().catch(() => ({}) as Record<string, string>);
  const total = passesPerMonth(settings);
  const scope = passScope(await getAccess(userId));
  if (!scope) return { ok: false, reason: "no_access" };
  if (await accessIsHandedDown(userId)) return { ok: false, reason: "not_paid" };
  return await sql().begin(async (tx): Promise<PassResult> => {
    // Two quick taps must not both pass the quota check.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`gift-pass:${userId}`}, 0))`;
    const [row] = await tx<{ used: number }[]>`
      SELECT COUNT(*)::int AS used FROM club_gifts
      WHERE giver_id = ${userId} AND kind = 'pass' AND created_at > now() - interval '30 days'
        AND (status = 'redeemed' OR (status = 'open' AND link_expires_at > now()))`;
    const used = row?.used ?? 0;
    if (used >= total) return { ok: false, reason: "limit" };
    const code = newGiftCode();
    await tx`
      INSERT INTO club_gifts ${tx({
        code,
        kind: "pass",
        giver_id: userId,
        scope,
        days: PASS_DAYS,
        link_expires_at: new Date(Date.now() + PASS_LINK_DAYS * 86_400_000),
      })}`;
    return { ok: true, code, scope, left: total - used - 1 };
  });
}

export type RedeemResult =
  | {
      ok: true;
      kind: GiftKind;
      scope: AccessScope;
      days: number;
      expiresAt: Date;
      giverId: number;
    }
  | {
      ok: false;
      reason: "unknown" | "used" | "expired" | "refunded" | "own" | "not_new" | "revoked";
    };

/** Why a gift can't be opened, or null if it can (read-only, for the offer screen). */
export function giftBlocker(
  g: GiftRow | null,
  userId: number,
  now = Date.now(),
): Exclude<RedeemResult, { ok: true }>["reason"] | null {
  if (!g) return "unknown";
  if (g.status === "refunded") return "refunded";
  if (g.status === "redeemed") return "used";
  if (new Date(g.link_expires_at).getTime() <= now) return "expired";
  if (g.giver_id === userId) return "own";
  return null;
}

/**
 * Open a gift or a pass for this user, once. A pass is only for someone who
 * has never had closed-catalogue access or used another pass, and only while
 * its giver still has access of their own.
 */
export async function redeemGift(
  code: string,
  userId: number,
  username?: string | null,
): Promise<RedeemResult> {
  await ensureGiftSchema();
  return await sql().begin(async (tx): Promise<RedeemResult> => {
    // One redemption per user at a time, so two passes can't both count as "first".
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`gift-redeem:${userId}`}, 0))`;
    const [raw] = await tx<GiftRow[]>`
      SELECT * FROM club_gifts WHERE code = ${code} FOR UPDATE`;
    const g = raw ? toGift(raw) : null;
    const blocker = giftBlocker(g, userId);
    if (blocker || !g) return { ok: false, reason: blocker ?? "unknown" };
    if (g.kind === "pass") {
      const [hadAccess] = await tx`
        SELECT 1 FROM club_access WHERE tg_user_id = ${userId} LIMIT 1`;
      const [hadPass] = await tx`
        SELECT 1 FROM club_gifts WHERE redeemed_by = ${userId} AND kind = 'pass' LIMIT 1`;
      if (hadAccess || hadPass) return { ok: false, reason: "not_new" };
      if (!(await passGiverActive(g.giver_id))) return { ok: false, reason: "revoked" };
    }
    const expiresAt = await extendAccess(tx, userId, g.scope, g.days, username);
    if (g.kind === "pass") {
      // A 48-hour pass would get the "ends in 3 days" reminder at once; only
      // the "access ended" one (with the offer to continue) should go out.
      await tx`
        UPDATE club_access SET reminder_stage = 1
        WHERE tg_user_id = ${userId} AND scope = ${g.scope}`;
    }
    await logAccess(tx, {
      userId,
      scope: g.scope,
      action: "grant",
      source: g.kind,
      days: g.days,
      expiresAt,
      actor: { first_name: g.kind === "gift" ? "подарок" : "гостевой пропуск" },
    });
    await tx`
      UPDATE club_gifts SET status = 'redeemed', redeemed_by = ${userId}, redeemed_at = now()
      WHERE code = ${code}`;
    return { ok: true, kind: g.kind, scope: g.scope, days: g.days, expiresAt, giverId: g.giver_id };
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
  /** Gifts and passes opened in the period. */
  giftsRedeemed: number;
  passesIssued: number;
  passesRedeemed: number;
  /** Pass guests (opened in the period) who later paid for access themselves. */
  passesConverted: number;
};

export const EMPTY_GIFT_STATS: GiftStats = {
  available: false,
  sold: 0,
  stars: 0,
  giftsRedeemed: 0,
  passesIssued: 0,
  passesRedeemed: 0,
  passesConverted: 0,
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
  const [r] = await s<Omit<GiftStats, "available" | "passesConverted">[]>`
    SELECT
      COUNT(*) FILTER (WHERE kind = 'gift' AND created_at >= ${since} AND status <> 'refunded')::int AS sold,
      COALESCE(SUM(stars) FILTER (WHERE kind = 'gift' AND created_at >= ${since} AND status <> 'refunded'), 0)::int AS stars,
      COUNT(*) FILTER (WHERE kind = 'gift' AND redeemed_at >= ${since})::int AS "giftsRedeemed",
      COUNT(*) FILTER (WHERE kind = 'pass' AND created_at >= ${since})::int AS "passesIssued",
      COUNT(*) FILTER (WHERE kind = 'pass' AND redeemed_at >= ${since})::int AS "passesRedeemed"
    FROM club_gifts`;
  const [conv] = await s<{ n: number }[]>`
    SELECT COUNT(DISTINCT g.redeemed_by)::int AS n
    FROM club_gifts g
    WHERE g.kind = 'pass' AND g.redeemed_at >= ${since}
      AND (
        EXISTS (SELECT 1 FROM club_payments p
          WHERE p.tg_user_id = g.redeemed_by AND p.status = 'paid' AND p.created_at > g.redeemed_at)
        OR EXISTS (SELECT 1 FROM club_manual_orders o
          WHERE o.tg_user_id = g.redeemed_by AND o.status = 'paid' AND o.updated_at > g.redeemed_at)
      )`;
  return { available: true, ...r, passesConverted: conv?.n ?? 0 };
}

/** The giver's links nobody has opened yet, newest first (to resend a lost link). */
export async function listOpenGifts(userId: number, limit = 5): Promise<GiftRow[]> {
  await ensureGiftSchema();
  const rows = await sql()<GiftRow[]>`
    SELECT * FROM club_gifts
    WHERE giver_id = ${userId} AND status = 'open' AND link_expires_at > now()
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

/** Whether a guest pass could open for this person: no club access ever, no pass used. */
export async function isNewToClub(userId: number): Promise<boolean> {
  await ensureGiftSchema();
  const [had] = await sql()`
    SELECT 1 FROM club_access WHERE tg_user_id = ${userId}
    UNION ALL
    SELECT 1 FROM club_gifts WHERE redeemed_by = ${userId} AND kind = 'pass'
    LIMIT 1`;
  return !had;
}

/** Short signature for inline-invite buttons, so nobody can spend another guest's passes. */
export function inviteSig(giverId: number, secret = process.env.BOT_TOKEN ?? ""): string {
  return crypto.createHmac("sha256", secret).update(`invite:${giverId}`).digest("hex").slice(0, 12);
}
