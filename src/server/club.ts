import crypto from "node:crypto";
import { Api } from "grammy";
import { dbAvailable, ensureSchema, getSettings, sql } from "./db";

// Paid private catalogue: access to profiles that are not in the free public
// catalogue (top models, media personalities, bloggers), sold for Telegram
// Stars (XTR) or granted by a manager. It pays for viewing profiles only, never
// for a meeting or any service of a model, and it is offered to adults only.
// ("club" in identifiers and table names is historical.)

export type ClubPlanId = "month" | "year";

export type ClubPlan = {
  id: ClubPlanId;
  days: number;
  /** Default price in Stars; the owner can override it with /set club_price_<id>. */
  defaultStars: number;
  title: string;
};

export const CLUB_PLANS: readonly ClubPlan[] = [
  { id: "month", days: 30, defaultStars: 1500, title: "Закрытый каталог · 30 дней" },
  { id: "year", days: 365, defaultStars: 12000, title: "Закрытый каталог · 12 месяцев" },
];

export const CLUB_PRICE_KEYS = CLUB_PLANS.map((p) => `club_price_${p.id}`);

export const CLUB_DESCRIPTION =
  "Доступ к закрытому каталогу RASPUTIN: ТОП-модели, медийные личности и блогеры, " +
  "которых нет в открытом каталоге. Оплачивается только просмотр анкет, не встречи " +
  "и не услуги моделей. 18+.";

export function getPlan(id: string): ClubPlan | undefined {
  return CLUB_PLANS.find((p) => p.id === id);
}

/** Current price of a plan in Stars, honouring a positive integer override. */
export function planPrice(plan: ClubPlan, settings: Record<string, string> = {}): number {
  const raw = settings[`club_price_${plan.id}`]?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 100_000 ? n : plan.defaultStars;
}

export async function clubPrices(): Promise<Record<ClubPlanId, number>> {
  let settings: Record<string, string> = {};
  if (dbAvailable()) {
    try {
      settings = await getSettings();
    } catch (e) {
      console.error("[club] getSettings failed, using default prices:", e);
    }
  }
  return Object.fromEntries(CLUB_PLANS.map((p) => [p.id, planPrice(p, settings)])) as Record<
    ClubPlanId,
    number
  >;
}

// ---- invoice payload ----
// Format: club:<plan>:<telegram user id>:<price in stars>. Telegram returns it
// untouched in pre_checkout_query / successful_payment, so the bot can check
// who pays, for what, and that the price is still current.

export type ClubPayload = { plan: ClubPlan; userId: number; stars: number };

export function encodePayload(plan: ClubPlan, userId: number, stars: number): string {
  return `club:${plan.id}:${userId}:${stars}`;
}

export function parsePayload(raw: string | undefined): ClubPayload | null {
  const m = /^club:([a-z]+):(\d{1,20}):(\d{1,7})$/.exec(raw ?? "");
  if (!m) return null;
  const plan = getPlan(m[1]);
  const userId = Number(m[2]);
  const stars = Number(m[3]);
  if (!plan || !Number.isSafeInteger(userId) || userId <= 0 || stars <= 0) return null;
  return { plan, userId, stars };
}

/** New expiry: paid days are added on top of any time still left. */
export function extendExpiry(current: Date | null, days: number, now = new Date()): Date {
  const from = current && current.getTime() > now.getTime() ? current : now;
  return new Date(from.getTime() + days * 86_400_000);
}

// ---- storage ----

let _clubSchema: Promise<void> | null = null;

function ensureClubSchema(): Promise<void> {
  if (!_clubSchema) {
    const s = sql();
    _clubSchema = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS club_members (
          tg_user_id BIGINT PRIMARY KEY,
          tg_username TEXT,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS club_payments (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          tg_user_id BIGINT NOT NULL,
          tg_username TEXT,
          plan TEXT NOT NULL,
          days INT NOT NULL,
          stars INT NOT NULL,
          charge_id TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'paid',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_club_payments_user ON club_payments(tg_user_id)`;
    })().catch((e) => {
      _clubSchema = null;
      throw e;
    });
  }
  return _clubSchema;
}

export type Membership = { active: boolean; expiresAt: string | null };

export async function getMembership(userId: number): Promise<Membership> {
  if (!dbAvailable()) return { active: false, expiresAt: null };
  await ensureClubSchema();
  const [row] = await sql()<{ expires_at: Date }[]>`
    SELECT expires_at FROM club_members WHERE tg_user_id = ${userId} LIMIT 1`;
  if (!row) return { active: false, expiresAt: null };
  const expires = new Date(row.expires_at);
  return { active: expires.getTime() > Date.now(), expiresAt: expires.toISOString() };
}

export type RecordedPayment = { duplicate: boolean; expiresAt: Date | null };

/**
 * Store a successful payment and extend the membership in one transaction.
 * Idempotent on Telegram's charge id: a re-delivered update changes nothing.
 */
export async function recordPayment(p: {
  userId: number;
  username?: string | null;
  plan: ClubPlan;
  stars: number;
  chargeId: string;
}): Promise<RecordedPayment> {
  await ensureClubSchema();
  return await sql().begin(async (tx) => {
    const inserted = await tx`
      INSERT INTO club_payments ${tx({
        tg_user_id: p.userId,
        tg_username: p.username ?? null,
        plan: p.plan.id,
        days: p.plan.days,
        stars: p.stars,
        charge_id: p.chargeId,
      })}
      ON CONFLICT (charge_id) DO NOTHING
      RETURNING id`;
    if (inserted.length === 0) return { duplicate: true, expiresAt: null };

    const [cur] = await tx<{ expires_at: Date }[]>`
      SELECT expires_at FROM club_members WHERE tg_user_id = ${p.userId} FOR UPDATE`;
    const expires = extendExpiry(cur ? new Date(cur.expires_at) : null, p.plan.days);
    await tx`
      INSERT INTO club_members ${tx({
        tg_user_id: p.userId,
        tg_username: p.username ?? null,
        expires_at: expires,
      })}
      ON CONFLICT (tg_user_id) DO UPDATE SET
        expires_at = EXCLUDED.expires_at,
        tg_username = COALESCE(EXCLUDED.tg_username, club_members.tg_username),
        updated_at = now()`;
    return { duplicate: false, expiresAt: expires };
  });
}

export type ClubPaymentRow = {
  tg_user_id: number;
  tg_username: string | null;
  plan: string;
  days: number;
  stars: number;
  charge_id: string;
  status: "paid" | "refunded";
  created_at: Date;
};

export async function findPayment(chargeId: string): Promise<ClubPaymentRow | null> {
  await ensureClubSchema();
  const [row] = await sql()<ClubPaymentRow[]>`
    SELECT * FROM club_payments WHERE charge_id = ${chargeId} LIMIT 1`;
  return row ?? null;
}

/** Mark a payment refunded and take its days back from the membership. */
export async function markRefunded(chargeId: string): Promise<void> {
  await ensureClubSchema();
  await sql().begin(async (tx) => {
    const [pay] = await tx<{ tg_user_id: number; days: number }[]>`
      UPDATE club_payments SET status = 'refunded'
      WHERE charge_id = ${chargeId} AND status = 'paid'
      RETURNING tg_user_id, days`;
    if (!pay) return;
    await tx`
      UPDATE club_members
      SET expires_at = expires_at - make_interval(days => ${pay.days}), updated_at = now()
      WHERE tg_user_id = ${pay.tg_user_id}`;
  });
}

export type ClubStats = {
  activeMembers: number;
  paidStars: number;
  payments: number;
  recent: ClubPaymentRow[];
};

export async function getClubStats(): Promise<ClubStats> {
  await ensureClubSchema();
  const s = sql();
  const [m] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM club_members WHERE expires_at > now()`;
  const [p] = await s<{ n: number; stars: number }[]>`
    SELECT COUNT(*)::int AS n, COALESCE(SUM(stars), 0)::int AS stars
    FROM club_payments WHERE status = 'paid'`;
  const recent = await s<ClubPaymentRow[]>`
    SELECT * FROM club_payments ORDER BY created_at DESC LIMIT 10`;
  return {
    activeMembers: m?.n ?? 0,
    paidStars: p?.stars ?? 0,
    payments: p?.n ?? 0,
    recent,
  };
}

// ---- invoices ----

/** A t.me/$… invoice link the Mini App opens with WebApp.openInvoice. */
export async function createClubInvoiceLink(
  plan: ClubPlan,
  userId: number,
  stars: number,
): Promise<string> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) throw new Error("BOT_TOKEN is not set");
  // Stars invoices take an empty provider token and the XTR currency.
  return await new Api(token).createInvoiceLink(
    plan.title,
    CLUB_DESCRIPTION,
    encodePayload(plan, userId, stars),
    "",
    "XTR",
    [{ label: plan.title, amount: stars }],
  );
}

/** Line for an admin's inquiry card when the sender is an active club member. */
export async function memberBadge(userId?: number): Promise<string | null> {
  if (!userId || !dbAvailable()) return null;
  try {
    const m = await getMembership(userId);
    return m.active && m.expiresAt
      ? `🔒 Доступ к закрытому каталогу до ${formatDate(m.expiresAt)}`
      : null;
  } catch (e) {
    console.error("[club] membership lookup failed:", e);
    return null;
  }
}

/** Grant (or extend) a membership by hand, e.g. a manager approving a request. */
export async function grantMembership(
  userId: number,
  days: number,
  username?: string | null,
): Promise<Date> {
  await ensureClubSchema();
  return await sql().begin(async (tx) => {
    const [cur] = await tx<{ expires_at: Date }[]>`
      SELECT expires_at FROM club_members WHERE tg_user_id = ${userId} FOR UPDATE`;
    const expires = extendExpiry(cur ? new Date(cur.expires_at) : null, days);
    await tx`
      INSERT INTO club_members ${tx({
        tg_user_id: userId,
        tg_username: username ?? null,
        expires_at: expires,
      })}
      ON CONFLICT (tg_user_id) DO UPDATE SET
        expires_at = EXCLUDED.expires_at,
        tg_username = COALESCE(EXCLUDED.tg_username, club_members.tg_username),
        updated_at = now()`;
    return expires;
  });
}

// ---- signed photo URLs for the closed catalogue ----
// Photos of private profiles are served only with a short-lived signature that
// the server hands to club members, so a copied /uploads/<name> link is a 404.

const SIG_TTL_S = 2 * 3600;

function sigKey(): Buffer | null {
  const token = process.env.BOT_TOKEN?.trim();
  return token ? crypto.createHmac("sha256", "ClubPhotos").update(token).digest() : null;
}

function sign(name: string, exp: number, key: Buffer): string {
  return crypto.createHmac("sha256", key).update(`${name}:${exp}`).digest("base64url").slice(0, 32);
}

/** `/uploads/<name>?t=<exp>.<sig>`, stable for an hour so the browser can cache it. */
export function signedUploadUrl(name: string, now = Date.now()): string {
  const key = sigKey();
  if (!key || /^https?:\/\//i.test(name))
    return /^https?:\/\//i.test(name) ? name : `/uploads/${name}`;
  const exp = Math.floor(now / 3_600_000) * 3600 + SIG_TTL_S;
  return `/uploads/${name}?t=${exp}.${sign(name, exp, key)}`;
}

export function verifyUploadToken(name: string, token: string | null, now = Date.now()): boolean {
  const key = sigKey();
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{32})$/.exec(token ?? "");
  if (!key || !m) return false;
  const exp = Number(m[1]);
  if (exp * 1000 < now) return false;
  const a = Buffer.from(sign(name, exp, key));
  const b = Buffer.from(m[2]);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---- access requests handled by a manager ----

export function accessRequestText(
  user: { id: number; username?: string; first_name?: string },
  source: string,
): string {
  const esc = (v = "") =>
    v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const who = user.username ? "@" + esc(user.username) : esc(user.first_name || "гость");
  return [
    "🔑 <b>Запрос доступа в закрытый каталог</b>",
    `От: ${who} (<code>${user.id}</code>)`,
    `Источник: ${esc(source)}`,
    "",
    "Выдайте доступ кнопкой ниже или откажите. Клиент получит сообщение от бота.",
  ].join("\n");
}

export function accessRequestKeyboard(userId: number) {
  const b = (text: string, data: string) => ({ text, callback_data: data });
  return {
    inline_keyboard: [
      [b("✅ 30 дней", `club:grant:${userId}:30`), b("✅ 1 год", `club:grant:${userId}:365`)],
      [b("✖ Отказать", `club:deny:${userId}`)],
    ],
  };
}

export function formatDate(d: Date | string): string {
  return new Date(d).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Moscow",
  });
}
