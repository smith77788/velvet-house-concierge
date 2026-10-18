import { dbAvailable, sql } from "./db";
import { ensureClubSchema } from "./club";

// Promo codes for the closed catalogue: a manager creates a code with a
// percentage off Stars prices, the guest activates it (/promo CODE or the
// link t.me/<bot>?start=promo_CODE) and the next invoice is cheaper. One
// active code per guest; it is used up by the first paid invoice, and the same
// guest can't activate that code again (otherwise a "first month" discount
// would quietly become a permanent one).

export const PROMO_CODE_RE = /^[A-Z0-9]{3,20}$/;
/** Days an activated code stays on the guest before it lapses unused. */
export const PROMO_CLAIM_DAYS = 7;

let _schema: Promise<void> | null = null;

function ensurePromoSchema(): Promise<void> {
  if (!_schema) {
    _schema = (async () => {
      await ensureClubSchema();
      const s = sql();
      await s`
        CREATE TABLE IF NOT EXISTS club_promo_codes (
          code TEXT PRIMARY KEY,
          pct INT NOT NULL,
          max_uses INT,
          used INT NOT NULL DEFAULT 0,
          expires_at TIMESTAMPTZ,
          active BOOLEAN NOT NULL DEFAULT true,
          created_by TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS club_promo_claims (
          tg_user_id BIGINT PRIMARY KEY,
          code TEXT NOT NULL,
          claimed_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      // Who already paid with which code: each guest gets a code's discount once.
      await s`
        CREATE TABLE IF NOT EXISTS club_promo_uses (
          code TEXT NOT NULL,
          tg_user_id BIGINT NOT NULL,
          used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (code, tg_user_id)
        )
      `;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Stars after the discount, never below 1. */
export function discounted(stars: number, pct: number): number {
  return Math.max(1, Math.round((stars * (100 - pct)) / 100));
}

export type PromoRow = {
  code: string;
  pct: number;
  max_uses: number | null;
  used: number;
  expires_at: Date | null;
  active: boolean;
};

export async function createPromo(input: {
  code: string;
  pct: number;
  maxUses?: number | null;
  days?: number | null;
  by?: string | null;
}): Promise<boolean> {
  const code = normalizeCode(input.code);
  if (!PROMO_CODE_RE.test(code) || !(input.pct >= 5 && input.pct <= 90)) return false;
  await ensurePromoSchema();
  const expires = input.days ? new Date(Date.now() + input.days * 86_400_000) : null;
  await sql()`
    INSERT INTO club_promo_codes ${sql()({
      code,
      pct: Math.round(input.pct),
      max_uses: input.maxUses ?? null,
      expires_at: expires,
      created_by: input.by ?? null,
    })}
    ON CONFLICT (code) DO UPDATE SET pct = EXCLUDED.pct, max_uses = EXCLUDED.max_uses,
      expires_at = EXCLUDED.expires_at, active = true`;
  return true;
}

export async function disablePromo(code: string): Promise<boolean> {
  await ensurePromoSchema();
  const rows = await sql()`
    UPDATE club_promo_codes SET active = false WHERE code = ${normalizeCode(code)} RETURNING code`;
  return rows.length > 0;
}

export async function listPromos(): Promise<PromoRow[]> {
  await ensurePromoSchema();
  return await sql()<PromoRow[]>`
    SELECT code, pct, max_uses, used, expires_at, active FROM club_promo_codes
    ORDER BY active DESC, created_at DESC LIMIT 30`;
}

export type ClaimResult =
  { ok: true; pct: number } | { ok: false; reason: "unknown" | "expired" | "exhausted" | "used" };

/** Put a code on the guest (replacing any earlier one). */
export async function claimPromo(userId: number, raw: string): Promise<ClaimResult> {
  const code = normalizeCode(raw);
  if (!PROMO_CODE_RE.test(code)) return { ok: false, reason: "unknown" };
  await ensurePromoSchema();
  const [p] = await sql()<PromoRow[]>`
    SELECT code, pct, max_uses, used, expires_at, active FROM club_promo_codes
    WHERE code = ${code}`;
  if (!p || !p.active) return { ok: false, reason: "unknown" };
  if (p.expires_at && new Date(p.expires_at).getTime() < Date.now()) {
    return { ok: false, reason: "expired" };
  }
  if (p.max_uses !== null && p.used >= p.max_uses) return { ok: false, reason: "exhausted" };
  const [used] = await sql()`
    SELECT 1 FROM club_promo_uses WHERE code = ${code} AND tg_user_id = ${userId}`;
  if (used) return { ok: false, reason: "used" };
  await sql()`
    INSERT INTO club_promo_claims (tg_user_id, code) VALUES (${userId}, ${code})
    ON CONFLICT (tg_user_id) DO UPDATE SET code = EXCLUDED.code, claimed_at = now()`;
  return { ok: true, pct: p.pct };
}

/** The guest's usable discount in percent, or 0. */
export async function activeDiscount(
  userId: number,
): Promise<{ code: string; pct: number } | null> {
  if (!dbAvailable()) return null;
  try {
    await ensurePromoSchema();
    const [row] = await sql()<{ code: string; pct: number }[]>`
      SELECT c.code, p.pct FROM club_promo_claims c
      JOIN club_promo_codes p ON p.code = c.code
      WHERE c.tg_user_id = ${userId} AND p.active
        AND c.claimed_at > now() - make_interval(days => ${PROMO_CLAIM_DAYS})
        AND (p.expires_at IS NULL OR p.expires_at > now())
        AND (p.max_uses IS NULL OR p.used < p.max_uses)
        AND NOT EXISTS (SELECT 1 FROM club_promo_uses u
          WHERE u.code = c.code AND u.tg_user_id = c.tg_user_id)`;
    return row ?? null;
  } catch (e) {
    console.warn("[promo] discount lookup failed:", (e as Error).message);
    return null;
  }
}

/** Stars this guest pays for this plan right now (base price less their code). */
export async function priceForGuest(
  userId: number,
  base: number,
): Promise<{ stars: number; code: string | null; pct: number }> {
  const d = await activeDiscount(userId);
  return d
    ? { stars: discounted(base, d.pct), code: d.code, pct: d.pct }
    : { stars: base, code: null, pct: 0 };
}

/** After a paid invoice: count the use, remember it, and take the code off the guest. */
export async function consumePromo(userId: number): Promise<void> {
  if (!dbAvailable()) return;
  await ensurePromoSchema();
  await sql().begin(async (tx) => {
    const [c] = await tx<{ code: string }[]>`
      DELETE FROM club_promo_claims WHERE tg_user_id = ${userId} RETURNING code`;
    if (!c) return;
    // Count a guest once per code, even if the claim was somehow re-created.
    const fresh = await tx`
      INSERT INTO club_promo_uses (code, tg_user_id) VALUES (${c.code}, ${userId})
      ON CONFLICT DO NOTHING RETURNING code`;
    if (fresh.length) await tx`UPDATE club_promo_codes SET used = used + 1 WHERE code = ${c.code}`;
  });
}
