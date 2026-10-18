import crypto from "node:crypto";
import { dbAvailable, ensureSchema, getSettings, sql, type DBLead } from "./db";
import { LEVELS, levelFor, perksFor, type LoyaltyLevel } from "@/lib/loyalty-levels";

export {
  DEFAULT_PERKS,
  LEVELS,
  levelFor,
  perksFor,
  perksKey,
  PERKS_KEYS,
  type LoyaltyLevel,
} from "@/lib/loyalty-levels";

// Loyalty and referrals for guests, keyed by their Telegram id.
//
// • Status grows with fulfilled requests (a request a manager closed) and with
//   friends a guest recommended who became guests themselves.
// • Every guest has a personal link t.me/<bot>?start=ref_<code>. A new guest
//   who opens it is remembered as recommended by its owner; the owner is told
//   (without names) once that friend's first request is fulfilled.
// • Counters live here, not in `leads`, so the lead retention cleanup never
//   lowers anyone's status. Perks are owner-editable texts, applied by the
//   manager personally: nothing is charged or discounted automatically.

export type LoyaltyMember = {
  tg_user_id: number;
  ref_code: string;
  referred_by: number | null;
  visits: number;
  referrals: number;
  created_at: string;
};

export type LoyaltyState = {
  level: LoyaltyLevel;
  levelName: string;
  score: number;
  visits: number;
  referrals: number;
  next: { level: LoyaltyLevel; name: string; need: number } | null;
  perks: string;
  refCode: string;
};

// ---------- pure ----------

const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** 8 characters, no look-alikes (l/1, o/0, i). */
export function newRefCode(): string {
  const bytes = crypto.randomBytes(8);
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

export const REF_RE = /^ref_([a-z2-9]{8})$/;

export const refLink = (bot: string, code: string) => `https://t.me/${bot}?start=ref_${code}`;

/** The public ladder: every level with its threshold and perks. */
export async function loyaltyLadder(locale = "ru") {
  const settings = dbAvailable()
    ? await getSettings().catch(() => ({}) as Record<string, string>)
    : {};
  return LEVELS.map((l) => ({ ...l, perks: perksFor(l.id, locale, settings) }));
}

// ---------- storage ----------

let _ready: Promise<void> | null = null;

export function ensureLoyaltySchema(): Promise<void> {
  if (!_ready) {
    _ready = (async () => {
      await ensureSchema();
      const s = sql();
      await s`
        CREATE TABLE IF NOT EXISTS loyalty_members (
          tg_user_id BIGINT PRIMARY KEY,
          ref_code TEXT NOT NULL UNIQUE,
          referred_by BIGINT,
          visits INT NOT NULL DEFAULT 0,
          referrals INT NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS loyalty_counted_at TIMESTAMPTZ`;
      await s`CREATE INDEX IF NOT EXISTS idx_loyalty_ref ON loyalty_members(referred_by)`;
    })().catch((e) => {
      _ready = null;
      throw e;
    });
  }
  return _ready;
}

const toMember = (r: LoyaltyMember): LoyaltyMember => ({
  ...r,
  tg_user_id: Number(r.tg_user_id),
  referred_by: r.referred_by === null ? null : Number(r.referred_by),
});

export async function getMember(tgUserId: number): Promise<LoyaltyMember | null> {
  await ensureLoyaltySchema();
  const [row] = await sql()<LoyaltyMember[]>`
    SELECT * FROM loyalty_members WHERE tg_user_id = ${tgUserId} LIMIT 1`;
  return row ? toMember(row) : null;
}

/** The guest's membership, created on first use (with a fresh link code). */
export async function ensureMember(tgUserId: number, referredBy: number | null = null) {
  await ensureLoyaltySchema();
  const s = sql();
  for (let attempt = 0; attempt < 3; attempt++) {
    const [row] = await s<LoyaltyMember[]>`
      INSERT INTO loyalty_members ${s({
        tg_user_id: tgUserId,
        ref_code: newRefCode(),
        referred_by: referredBy,
      })}
      ON CONFLICT (tg_user_id) DO UPDATE SET tg_user_id = EXCLUDED.tg_user_id
      RETURNING *`.catch((e: { code?: string; constraint_name?: string }) => {
      // A code collision (astronomically rare): try another code.
      if (e.code === "23505" && e.constraint_name?.includes("ref_code")) return [];
      throw e;
    });
    if (row) return toMember(row);
  }
  throw new Error("could not allocate a referral code");
}

export type ReferralOutcome = "linked" | "own_link" | "not_new" | "unknown_code";

/**
 * Someone opened a referral link. Only a person new to the agency (no
 * membership and no request yet) is linked, and never to their own link.
 */
export async function acceptReferral(tgUserId: number, code: string): Promise<ReferralOutcome> {
  await ensureLoyaltySchema();
  const s = sql();
  const [owner] = await s<LoyaltyMember[]>`
    SELECT * FROM loyalty_members WHERE ref_code = ${code} LIMIT 1`;
  if (!owner) return "unknown_code";
  if (Number(owner.tg_user_id) === tgUserId) return "own_link";
  const [existing] = await s`SELECT 1 FROM loyalty_members WHERE tg_user_id = ${tgUserId}`;
  const [lead] = await s`SELECT 1 FROM leads WHERE tg_user_id = ${tgUserId} LIMIT 1`;
  // Someone who has been using the bot or the app for a while is not new
  // either (the CRM records every Telegram visitor; it may not exist yet).
  const [known] = await s`
    SELECT 1 FROM clients
    WHERE tg_user_id = ${tgUserId} AND first_seen_at < now() - interval '10 minutes'
    LIMIT 1`.catch(() => []);
  if (existing || lead || known) return "not_new";
  await ensureMember(tgUserId, Number(owner.tg_user_id));
  return "linked";
}

/**
 * A request was fulfilled (closed). Counts once per request even if it is
 * reopened and closed again. When it is a recommended guest's first
 * fulfilled request, their referrer is credited. Returns the referrer to
 * thank, if any.
 */
export async function countFulfilled(lead: DBLead): Promise<{ referrer: number | null }> {
  if (!lead.tg_user_id || !dbAvailable()) return { referrer: null };
  await ensureLoyaltySchema();
  const s = sql();
  const claimed = await s`
    UPDATE leads SET loyalty_counted_at = now()
    WHERE id = ${lead.id} AND loyalty_counted_at IS NULL RETURNING id`;
  if (!claimed.length) return { referrer: null };
  const guest = Number(lead.tg_user_id);
  await ensureMember(guest);
  const [m] = await s<LoyaltyMember[]>`
    UPDATE loyalty_members SET visits = visits + 1
    WHERE tg_user_id = ${guest} RETURNING *`;
  if (!m || m.visits !== 1 || m.referred_by === null) return { referrer: null };
  const referrer = Number(m.referred_by);
  await s`UPDATE loyalty_members SET referrals = referrals + 1 WHERE tg_user_id = ${referrer}`;
  return { referrer };
}

export async function loyaltyState(tgUserId: number, locale = "ru"): Promise<LoyaltyState> {
  const m = await ensureMember(tgUserId);
  const score = m.visits + m.referrals;
  const { cur, next } = levelFor(score);
  const settings = await getSettings().catch(() => ({}) as Record<string, string>);
  return {
    level: cur.id,
    levelName: cur.name,
    score,
    visits: m.visits,
    referrals: m.referrals,
    next: next ? { level: next.id, name: next.name, need: next.min - score } : null,
    perks: perksFor(cur.id, locale, settings),
    refCode: m.ref_code,
  };
}

/** One line for the manager's lead card, or null for a first-time guest. */
export async function loyaltyBadge(tgUserId?: number): Promise<string | null> {
  if (!tgUserId || !dbAvailable()) return null;
  try {
    const m = await getMember(tgUserId);
    if (!m) return null;
    const { cur } = levelFor(m.visits + m.referrals);
    const parts = [
      m.visits ? `визитов: ${m.visits}` : "впервые",
      m.referrals ? `привёл друзей: ${m.referrals}` : null,
      m.referred_by ? "пришёл по рекомендации" : null,
    ].filter(Boolean);
    return `🎖 ${cur.name} · ${parts.join(" · ")}`;
  } catch (e) {
    console.error("[loyalty] badge lookup failed:", e);
    return null;
  }
}

export const REFERRAL_TEXT = {
  linked: {
    ru: "✦ Вас пригласил наш гость. Добро пожаловать: консьерж уделит вашему первому запросу особое внимание.",
    en: "✦ You were invited by one of our guests. Welcome: the concierge will take special care of your first request.",
    ar: "✦ لقد دعاك أحد ضيوفنا. أهلًا بك: سيولي الكونسيرج طلبك الأول عناية خاصة.",
  },
  thanks: {
    ru: "✦ Гость, которого вы порекомендовали, воспользовался нашими услугами. Спасибо! Ваш статус растёт: /bonus",
    en: "✦ A guest you recommended has used our services. Thank you! Your status grows: /bonus",
    ar: "✦ استفاد ضيف أوصيت به من خدماتنا. شكرًا لك! مستواك يرتفع: /bonus",
  },
} as const;

export const referralText = (k: keyof typeof REFERRAL_TEXT, locale?: string | null) => {
  const l = String(locale ?? "")
    .trim()
    .toLowerCase();
  if (!l || l.startsWith("ru")) return REFERRAL_TEXT[k].ru;
  return l.startsWith("ar") ? REFERRAL_TEXT[k].ar : REFERRAL_TEXT[k].en;
};
