import crypto from "node:crypto";
import { Api } from "grammy";
import type { TransactionSql } from "postgres";
import { claimSetting, dbAvailable, ensureSchema, getSettings, setSetting, sql } from "./db";
import { usdRubRate } from "./fx";
import { escapeHtml } from "./html";
import {
  DEFAULT_STAR_USD,
  fmtParts,
  fmtRubPrice,
  fmtStars,
  fmtThousands,
  parsePrice,
  splitStarsBy,
} from "@/lib/club-price-sync";
import { FOREVER_UNTIL_ISO, isForever } from "@/lib/club-access";
import { CITIES, getCity } from "@/lib/cities";
import { fixedWindowLimiter } from "@/lib/rate-limit";
import { allowDistributedRateLimit } from "./distributed-rate-limit";
import {
  MANUAL_PAYMENT_METHODS,
  MANUAL_METHOD_LABEL,
  type ManualPaymentMethod,
} from "@/lib/payment-methods";

// Paid private catalogue: access to profiles that are not in the free public
// catalogue (top models, media personalities, bloggers), sold for Telegram
// Stars (XTR) or granted by a manager. It pays for viewing profiles only, never
// for a meeting or any service of a model, and it is offered to adults only.
// ("club" in identifiers and table names is historical.)

export type ClubPlanId = "month" | "year" | "forever";

export type ClubPlan = {
  id: ClubPlanId;
  days: number;
  label: string;
};

/**
 * Days that stand for access without an end. Such access is stored with the
 * fixed FOREVER_UNTIL expiry, so every "expires_at > now()" check, reminder and
 * refund keeps working unchanged, and no reminder ever comes due for it.
 */
export const FOREVER_DAYS = 36_500;

/** The expiry of access bought "forever". */
export const FOREVER_UNTIL = new Date(FOREVER_UNTIL_ISO);

export { isForever };

/** The plan sold now: one price per scope, access without an end. */
export const FOREVER_PLAN: ClubPlan = { id: "forever", days: FOREVER_DAYS, label: "навсегда" };

/** Plans offered to guests: only access forever (all cities, or one city). */
export const CLUB_PLANS: readonly ClubPlan[] = [FOREVER_PLAN];

/**
 * Every plan the bot still understands. 30 days and 12 months are no longer
 * sold, but invoices, orders and part sets opened before the switch to access
 * forever still carry them and are honoured as they were bought.
 */
export const ALL_CLUB_PLANS: readonly ClubPlan[] = [
  { id: "month", days: 30, label: "30 дней" },
  { id: "year", days: 365, label: "12 месяцев" },
  FOREVER_PLAN,
];

/** What a purchase opens: every city at once, or one city (by slug). */
export type AccessScope = "all" | string;

export const ALL_CITIES: AccessScope = "all";

export function isValidScope(scope: string): boolean {
  return scope === ALL_CITIES || !!getCity(scope);
}

export function scopeLabel(scope: AccessScope): string {
  return scope === ALL_CITIES ? "все города" : (getCity(scope)?.ru ?? scope);
}

// Default prices in Stars. The owner overrides them with /set, e.g.
// club_price_forever (all cities) or club_price_city_forever (one city).
const DEFAULT_PRICES: Record<"all" | "city", Record<ClubPlanId, number>> = {
  all: { month: 1500, year: 12000, forever: 12000 },
  city: { month: 900, year: 7000, forever: 7000 },
};

export const CLUB_PRICE_KEYS = ["club_price_forever", "club_price_city_forever"];

export {
  MANUAL_PAYMENT_METHODS,
  MANUAL_METHOD_LABEL,
  type ManualPaymentMethod,
} from "@/lib/payment-methods";
export function isCryptoMethod(method: ManualPaymentMethod): boolean {
  return method !== "rub";
}

export type ManualClubOptions = {
  [method in ManualPaymentMethod]: Record<"all" | "city", Record<ClubPlanId, string | null>>;
};

/** Live coin prices in USD, for BTC/ETH amounts computed from the dollar price. */
export type CryptoRates = Partial<Record<"btc" | "eth", number>>;

const tier = (scope: AccessScope) => (scope === ALL_CITIES ? "all" : "city");

const manualPriceKey = (method: "rub" | "crypto" | "usd", plan: ClubPlan, scope: AccessScope) =>
  `club_price_${method}_${tier(scope)}_${plan.id}`;

const manualDetailsKey = (method: ManualPaymentMethod) => `club_payment_${method}_details`;

/** Every settings key the manual methods read, for the admin form and /set. */
export const MANUAL_SETTING_KEYS: string[] = [
  ...MANUAL_PAYMENT_METHODS.map(manualDetailsKey),
  ...(["rub", "usd", "crypto"] as const).flatMap((m) =>
    (["all", "city"] as const).flatMap((t) =>
      CLUB_PLANS.map((p) => `club_price_${m}_${t}_${p.id}`),
    ),
  ),
];

function validManualAmount(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  return value.length <= 80 &&
    /\d/.test(value) &&
    /^[\d\s.,]+(?:\s*[A-Za-zА-Яа-яЁё₽$€]{1,12})?$/.test(value)
    ? value
    : null;
}

/** "120", "120 $", "1 200,50 USD" → 120 / 1200.5; null when not a positive number. */
function usdNumber(raw: string | undefined): number | null {
  const m = /^\s*([\d\s]+(?:[.,]\d+)?)\s*(?:\$|usd|usdt|долл\.?)?\s*$/i.exec(raw ?? "");
  if (!m) return null;
  const n = Number(m[1].replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 && n < 10_000_000 ? n : null;
}

/** The dollar price of a plan from admin settings; null when it is not set. */
export function usdPrice(
  plan: ClubPlan,
  scope: AccessScope,
  settings: Record<string, string> = {},
): number | null {
  return usdNumber(settings[manualPriceKey("usd", plan, scope)]);
}

export function fmtUsd(n: number): string {
  // "8 000", like the rouble prices next to it; cents only when there are any.
  return Number.isInteger(n) ? fmtThousands(n) : n.toFixed(2);
}

/** Round a coin amount up, so the guest never underpays because of rounding. */
export function coinAmount(usd: number, rate: number, digits: number): string {
  const f = 10 ** digits;
  return (Math.ceil((usd / rate) * f) / f).toFixed(digits);
}

export function manualClubAmount(
  method: ManualPaymentMethod,
  plan: ClubPlan,
  scope: AccessScope,
  settings: Record<string, string> = {},
  rates: CryptoRates = {},
): string | null {
  if (method === "rub" || method === "crypto") {
    return validManualAmount(settings[manualPriceKey(method, plan, scope)]);
  }
  const usd = usdNumber(settings[manualPriceKey("usd", plan, scope)]);
  if (!usd) return null;
  if (method === "usdt" || method === "usdc") return `${fmtUsd(usd)} ${method.toUpperCase()}`;
  const rate = rates[method];
  if (!rate) return null;
  const coin = coinAmount(usd, rate, method === "btc" ? 6 : 5);
  return `${coin} ${method.toUpperCase()} (≈ ${fmtUsd(usd)} $)`;
}

export function manualClubDetails(
  method: ManualPaymentMethod,
  settings: Record<string, string> = {},
): string | null {
  const value = settings[manualDetailsKey(method)]?.trim() ?? "";
  return value.length > 0 && value.length <= 4000 ? value : null;
}

const RATES_TTL_MS = 5 * 60_000;
let ratesCache: { at: number; value: CryptoRates } | null = null;

/** BTC and ETH in USD from CoinGecko, cached for five minutes; {} when unreachable. */
export async function cryptoRates(): Promise<CryptoRates> {
  if (ratesCache && Date.now() - ratesCache.at < RATES_TTL_MS) return ratesCache.value;
  try {
    const res = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd",
      { signal: AbortSignal.timeout(4000), headers: { accept: "application/json" } },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = (await res.json()) as { bitcoin?: { usd?: number }; ethereum?: { usd?: number } };
    const value: CryptoRates = {};
    if (j.bitcoin?.usd && j.bitcoin.usd > 0) value.btc = j.bitcoin.usd;
    if (j.ethereum?.usd && j.ethereum.usd > 0) value.eth = j.ethereum.usd;
    ratesCache = { at: Date.now(), value };
    return value;
  } catch (e) {
    console.warn("[club] crypto rates unavailable:", (e as Error).message);
    // A stale rate is better than none for a while; after an hour, none.
    if (ratesCache && Date.now() - ratesCache.at < 60 * 60_000) return ratesCache.value;
    return {};
  }
}

/** Rates only when BTC/ETH can actually be offered (dollar price and wallet set). */
async function ratesIfNeeded(settings: Record<string, string>): Promise<CryptoRates> {
  const wanted = (["btc", "eth"] as const).some((m) => manualClubDetails(m, settings));
  const hasUsd = Object.keys(settings).some((k) => k.startsWith("club_price_usd_") && settings[k]);
  return wanted && hasUsd ? await cryptoRates() : {};
}

const priceKey = (plan: ClubPlan, scope: AccessScope) =>
  scope === ALL_CITIES ? `club_price_${plan.id}` : `club_price_city_${plan.id}`;

export const CLUB_DESCRIPTION =
  "Доступ к закрытому каталогу TRUMP CURVES: ТОП-модели, медийные личности и блогеры, " +
  "которых нет в открытом каталоге. Оплачивается только просмотр анкет, не встречи " +
  "и не услуги моделей. 18+.";

export function getPlan(id: string): ClubPlan | undefined {
  return ALL_CLUB_PLANS.find((p) => p.id === id);
}

export function invoiceTitle(
  plan: ClubPlan,
  scope: AccessScope,
  lang: "ru" | "en" | "ar" = "ru",
): string {
  // Telegram limits invoice titles to 32 characters. Keep the plan visible
  // while using a compact label so the longest supported city still fits.
  if (lang !== "ru") {
    const where =
      scope === ALL_CITIES
        ? { en: "all cities", ar: "كل المدن" }[lang]
        : (getCity(scope)?.[lang] ?? scope);
    const duration = {
      en: { month: "month", year: "year", forever: "forever" },
      ar: { month: "شهر", year: "سنة", forever: "دائم" },
    }[lang][plan.id];
    const title = `${lang === "en" ? "Access" : "الوصول"} · ${where} · ${duration}`;
    // "Access · Saint Petersburg · forever" would be cut mid-word: drop the
    // prefix first, as the Russian title does.
    return title.length <= 32 ? title : `${where} · ${duration}`.slice(0, 32);
  }
  const where = scope === ALL_CITIES ? "все города" : scopeLabel(scope);
  const duration = { month: "мес", year: "год", forever: "навсегда" }[plan.id];
  const title = `Каталог · ${where} · ${duration}`;
  // "Каталог · Санкт-Петербург · навсегда" is too long: the plan and city stay.
  return title.length <= 32 ? title : `${where} · ${duration}`.slice(0, 32);
}

/** Invoice description in the guest's language (same meaning as CLUB_DESCRIPTION). */
export function clubDescription(lang: "ru" | "en" | "ar" = "ru"): string {
  if (lang === "en") {
    return (
      "Access to the TRUMP CURVES private catalogue: top models, public figures and bloggers " +
      "not shown in the open catalogue. You pay only for viewing profiles, not for meetings " +
      "or any services of the models. 18+."
    );
  }
  if (lang === "ar") {
    return (
      "الوصول إلى الكتالوج الخاص لدى TRUMP CURVES: عارضات بارزات وشخصيات عامة ومدوّنات " +
      "غير موجودات في الكتالوج المفتوح. تدفع مقابل مشاهدة الملفات فقط، لا مقابل لقاءات " +
      "أو أي خدمات من العارضات. ‎18+‎."
    );
  }
  return CLUB_DESCRIPTION;
}

/**
 * The largest amount Telegram accepts in one Stars invoice. A dearer plan is
 * paid in several invoices of at most this much each (see splitStars), and
 * access opens with the last one. STARS_INVOICE_MAX adjusts it if Telegram
 * changes the limit.
 */
export const STARS_INVOICE_MAX = Number(process.env.STARS_INVOICE_MAX) || 100_000;

/** Whether a Stars price fits in one invoice. */
export function starsPayable(stars: number, max = STARS_INVOICE_MAX): boolean {
  return Number.isInteger(stars) && stars > 0 && stars <= max;
}

/** Largest Stars price the owner may set (up to 100 invoices at the current limit). */
export const STARS_PRICE_MAX = 10_000_000;

/** A Stars price as invoice amounts of at most STARS_INVOICE_MAX each (see splitStarsBy). */
export function splitStars(total: number, max = STARS_INVOICE_MAX): number[] {
  return splitStarsBy(total, max);
}

/** Current price in Stars, honouring a positive integer override. */
export function planPrice(
  plan: ClubPlan,
  settings: Record<string, string> = {},
  scope: AccessScope = ALL_CITIES,
): number {
  const raw = settings[priceKey(plan, scope)]?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n > 0 && n <= STARS_PRICE_MAX
    ? n
    : DEFAULT_PRICES[scope === ALL_CITIES ? "all" : "city"][plan.id];
}

const FOREVER_PRICES_COPIED = "club_forever_prices_copied";
let _foreverPrices: Promise<void> | null = null;

/**
 * Once, when access forever replaced 30 days / 12 months: the 12-month prices
 * (Stars, USDT, roubles, crypto) become the "forever" prices, so the switch
 * changes no amount the owner set. Prices set for "forever" are never touched.
 */
export function copyForeverPrices(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  if (!_foreverPrices) {
    _foreverPrices = (async () => {
      const s = sql();
      await ensureSchema();
      const [done] = await s`SELECT 1 FROM settings WHERE key = ${FOREVER_PRICES_COPIED}`;
      if (done) return;
      await s`
        INSERT INTO settings (key, value)
        SELECT regexp_replace(key, '_year$', '_forever'), value FROM settings
        WHERE key ~ '^club_price_(city_|(rub|usd|crypto)_(all|city)_)?year$' AND value <> ''
        ON CONFLICT (key) DO NOTHING`;
      // Also drops the cached settings, so the copied prices are read at once.
      await claimSetting(FOREVER_PRICES_COPIED, "1");
    })().catch((e) => {
      _foreverPrices = null;
      console.error("[club] forever prices not copied:", e);
    });
  }
  return _foreverPrices.then(() =>
    setOwnerForeverPrices().catch((e) => console.error("[club] owner prices not set:", e)),
  );
}

/** The owner's prices for access forever, in roubles (27.10.2026). */
export const OWNER_FOREVER_RUB = { all: 650_000, city: 200_000 } as const;

const OWNER_PRICES_SET = "club_forever_prices_owner_2026_10";

/**
 * Settings for the owner's rouble prices with USDT (whole dollars) and Stars
 * worked out from them at the given rates. A fixed crypto price the owner had
 * filled in follows the new USDT price; an empty one stays empty.
 */
export function ownerForeverPriceSettings(
  settings: Record<string, string>,
  usdRub: number,
  starUsd: number,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const tier of ["all", "city"] as const) {
    const rub = OWNER_FOREVER_RUB[tier];
    const usd = Math.round(rub / usdRub);
    out[`club_price_rub_${tier}_forever`] = fmtRubPrice(rub);
    out[`club_price_usd_${tier}_forever`] = String(usd);
    out[tier === "all" ? "club_price_forever" : "club_price_city_forever"] = fmtStars(
      usd / starUsd,
    );
    if (settings[`club_price_crypto_${tier}_forever`]?.trim()) {
      out[`club_price_crypto_${tier}_forever`] = `${usd} USDT`;
    }
  }
  return out;
}

let ownerPricesTriedAt = 0;

/**
 * Once: the owner's rouble prices, with USDT and Stars at the Central Bank's
 * dollar rate of the day (or the owner's own rate, if set). Without a rate
 * nothing is written and it is tried again ten minutes later.
 */
async function setOwnerForeverPrices(): Promise<void> {
  // Test databases keep the default prices their checks are written against.
  if (process.env.VITEST) return;
  if (Date.now() - ownerPricesTriedAt < 10 * 60_000) return;
  ownerPricesTriedAt = Date.now();
  const s = sql();
  const [done] = await s`SELECT 1 FROM settings WHERE key = ${OWNER_PRICES_SET}`;
  if (done) return;
  const settings = await getSettings();
  const usdRub = parsePrice(settings.club_usd_rub) ?? (await usdRubRate())?.value ?? null;
  if (!usdRub) {
    console.warn("[club] owner prices wait for a USD/RUB rate");
    return;
  }
  const starUsd = parsePrice(settings.club_star_usd) ?? DEFAULT_STAR_USD;
  for (const [key, value] of Object.entries(ownerForeverPriceSettings(settings, usdRub, starUsd))) {
    await setSetting(key, value);
  }
  await claimSetting(OWNER_PRICES_SET, String(Math.round(usdRub * 100) / 100));
  console.log("[club] owner forever prices set at", usdRub, "RUB/USD");
}

export type ClubPrices = Record<"all" | "city", Record<ClubPlanId, number>>;

/** Thrown when the owner's prices can't be read: nothing is sold at a guessed price. */
export class ClubPricesUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("club prices unavailable", { cause });
    this.name = "ClubPricesUnavailableError";
  }
}

/** The last prices read from the database, kept for a short read failure. */
let lastReadPrices: ClubPrices | null = null;

/** Test hook: forget the last prices read. */
export function resetClubPricesMemo(): void {
  lastReadPrices = null;
}

function pricesFrom(settings: Record<string, string>): ClubPrices {
  const row = (scope: AccessScope) =>
    Object.fromEntries(ALL_CLUB_PLANS.map((p) => [p.id, planPrice(p, settings, scope)])) as Record<
      ClubPlanId,
      number
    >;
  return { all: row(ALL_CITIES), city: row(CITIES[0].slug) };
}

/**
 * Current Stars prices. With a database, a failed read never falls back to the
 * built-in defaults (a tiny fraction of the owner's price): the last prices
 * read are used, and if there are none, ClubPricesUnavailableError is thrown so
 * no price is shown and no invoice is made until the prices can be read.
 */
export async function clubPrices(): Promise<ClubPrices> {
  if (!dbAvailable()) return pricesFrom({});
  let settings: Record<string, string>;
  try {
    await copyForeverPrices();
    settings = await getSettings();
  } catch (e) {
    if (lastReadPrices) {
      console.error("[club] getSettings failed, using the last prices read:", e);
      return structuredClone(lastReadPrices);
    }
    console.error("[club] getSettings failed, nothing is sold until prices are read:", e);
    throw new ClubPricesUnavailableError(e);
  }
  lastReadPrices = pricesFrom(settings);
  return structuredClone(lastReadPrices);
}

/**
 * Amounts for manager-confirmed payments, per method; null where the method
 * has no price or no details, so a guest never picks a method that can't work.
 */
export async function manualClubOptions(): Promise<ManualClubOptions> {
  let settings: Record<string, string> = {};
  if (dbAvailable()) {
    try {
      await copyForeverPrices();
      settings = await getSettings();
    } catch (e) {
      console.error("[club] getSettings failed, manual payment options unavailable:", e);
    }
  }
  const rates = await ratesIfNeeded(settings);
  return Object.fromEntries(
    MANUAL_PAYMENT_METHODS.map((method) => {
      const ready = !!manualClubDetails(method, settings);
      return [
        method,
        Object.fromEntries(
          ([ALL_CITIES, "city"] as const).map((scope) => [
            scope,
            Object.fromEntries(
              ALL_CLUB_PLANS.map((plan) => [
                plan.id,
                ready ? manualClubAmount(method, plan, scope, settings, rates) : null,
              ]),
            ),
          ]),
        ),
      ];
    }),
  ) as ManualClubOptions;
}

export const priceFor = (prices: ClubPrices, plan: ClubPlan, scope: AccessScope) =>
  prices[scope === ALL_CITIES ? "all" : "city"][plan.id];

// ---- invoice payload ----
// Format: club:<plan>:<scope>:<telegram user id>:<price in stars>. Telegram
// returns it untouched in pre_checkout_query / successful_payment, so the bot
// can check who pays, for what, and that the price is still current.
// The older form without <scope> (all cities) is still accepted.

export type ClubPayload = { plan: ClubPlan; scope: AccessScope; userId: number; stars: number };

export function encodePayload(
  plan: ClubPlan,
  scope: AccessScope,
  userId: number,
  stars: number,
): string {
  return `club:${plan.id}:${scope}:${userId}:${stars}`;
}

export function parsePayload(raw: string | undefined): ClubPayload | null {
  const m = /^club:([a-z]+):(?:([a-z][a-z-]{0,40}):)?(\d{1,20}):(\d{1,7})$/.exec(raw ?? "");
  if (!m) return null;
  const plan = getPlan(m[1]);
  const scope = m[2] ?? ALL_CITIES;
  const userId = Number(m[3]);
  const stars = Number(m[4]);
  if (!plan || !isValidScope(scope) || !Number.isSafeInteger(userId) || userId <= 0 || stars <= 0)
    return null;
  return { plan, scope, userId, stars };
}

// A price above one invoice's limit is paid in parts:
// clubx:<plan>:<scope>:<telegram user id>:<total stars>:<part>:<parts>.
// Each invoice carries the whole price, so the amount of every part follows
// from it, and the set stays the same even if the owner changes the price.

export type ClubPartPayload = ClubPayload & { part: number; parts: number };

export function encodePartPayload(
  plan: ClubPlan,
  scope: AccessScope,
  userId: number,
  total: number,
  part: number,
  parts: number,
): string {
  return `clubx:${plan.id}:${scope}:${userId}:${total}:${part}:${parts}`;
}

export function parsePartPayload(raw: string | undefined): ClubPartPayload | null {
  const m = /^clubx:([a-z]+):([a-z][a-z-]{0,40}):(\d{1,20}):(\d{1,9}):(\d{1,3}):(\d{1,3})$/.exec(
    raw ?? "",
  );
  if (!m) return null;
  const plan = getPlan(m[1]);
  const [scope, userId, stars, part, parts] = [m[2], Number(m[3]), Number(m[4]), +m[5], +m[6]];
  if (!plan || !isValidScope(scope) || !Number.isSafeInteger(userId) || userId <= 0) return null;
  if (stars <= 0 || part < 1 || part > parts || parts < 2) return null;
  return { plan, scope, userId, stars, part, parts };
}

/** What one part of a split price costs; null when the part doesn't belong to that price. */
export function partAmount(p: { stars: number; part: number; parts: number }): number | null {
  const amounts = splitStars(p.stars);
  return amounts.length === p.parts ? (amounts[p.part - 1] ?? null) : null;
}

/** New expiry: paid days are added on top of any time still left; FOREVER_DAYS never ends. */
export function extendExpiry(current: Date | null, days: number, now = new Date()): Date {
  if (days >= FOREVER_DAYS || isForever(current)) return new Date(FOREVER_UNTIL);
  const from = current && current.getTime() > now.getTime() ? current : now;
  return new Date(from.getTime() + days * 86_400_000);
}

// ---- storage ----

let _clubSchema: Promise<void> | null = null;

export function ensureClubSchema(): Promise<void> {
  if (!_clubSchema) {
    const s = sql();
    _clubSchema = (async () => {
      await ensureSchema();
      await copyForeverPrices();
      // One row per user and scope ("all" or a city slug).
      await s`
        CREATE TABLE IF NOT EXISTS club_access (
          tg_user_id BIGINT NOT NULL,
          scope TEXT NOT NULL,
          tg_username TEXT,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (tg_user_id, scope)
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
      await s`
        CREATE TABLE IF NOT EXISTS club_manual_orders (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          tg_user_id BIGINT NOT NULL,
          tg_username TEXT,
          plan TEXT NOT NULL,
          scope TEXT NOT NULL,
          method TEXT NOT NULL,
          amount TEXT NOT NULL,
          details TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          approved_by BIGINT,
          expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '24 hours'),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_club_manual_orders_user ON club_manual_orders(tg_user_id, created_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_club_manual_orders_status ON club_manual_orders(status, created_at DESC)`;
      // A receipt the guest sent to the bot for this order (photo or PDF).
      await s`ALTER TABLE club_manual_orders ADD COLUMN IF NOT EXISTS receipt_file_id TEXT`;
      await s`ALTER TABLE club_manual_orders ADD COLUMN IF NOT EXISTS receipt_kind TEXT`;
      await s`ALTER TABLE club_manual_orders ADD COLUMN IF NOT EXISTS receipt_at TIMESTAMPTZ`;
      // The same file or transaction across orders (Telegram's file_unique_id, or tx:<hash>).
      await s`ALTER TABLE club_manual_orders ADD COLUMN IF NOT EXISTS receipt_unique TEXT`;
      await s`CREATE INDEX IF NOT EXISTS idx_club_manual_orders_receipt ON club_manual_orders(receipt_unique)`;
      // A guest opened a Stars invoice; used to follow up once when it went unpaid.
      await s`
        CREATE TABLE IF NOT EXISTS club_checkout_intents (
          id BIGSERIAL PRIMARY KEY,
          tg_user_id BIGINT NOT NULL,
          plan TEXT NOT NULL,
          scope TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          nudged_at TIMESTAMPTZ
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_club_checkout_intents_user ON club_checkout_intents(tg_user_id, created_at DESC)`;
      // One reminder to a guest who asked for details but sent no receipt.
      await s`ALTER TABLE club_manual_orders ADD COLUMN IF NOT EXISTS nudged_at TIMESTAMPTZ`;
      // Managers are reminded once about a receipt left unchecked.
      await s`ALTER TABLE club_manual_orders ADD COLUMN IF NOT EXISTS receipt_nudged_at TIMESTAMPTZ`;
      // The guest was told once that an unpaid order lapsed.
      await s`ALTER TABLE club_manual_orders ADD COLUMN IF NOT EXISTS lapse_notified_at TIMESTAMPTZ`;
      await s`ALTER TABLE club_payments ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'all'`;
      await s`ALTER TABLE club_payments ADD COLUMN IF NOT EXISTS access_before_expires_at TIMESTAMPTZ`;
      await s`ALTER TABLE club_payments ADD COLUMN IF NOT EXISTS access_after_expires_at TIMESTAMPTZ`;
      // "stars" (Telegram) or "nowpayments" (crypto, confirmed by the provider).
      await s`ALTER TABLE club_payments ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'stars'`;
      // What was paid outside Stars, e.g. "120 $ · USDTTRC20".
      await s`ALTER TABLE club_payments ADD COLUMN IF NOT EXISTS amount TEXT`;
      await s`CREATE INDEX IF NOT EXISTS idx_club_payments_user ON club_payments(tg_user_id)`;
      // Parts of a price above one Stars invoice's limit. "paid" waits for the
      // rest of its set, "used" became one club_payments row (payment_charge),
      // "extra" paid a part twice, "refunded" went back to the guest.
      await s`
        CREATE TABLE IF NOT EXISTS club_payment_parts (
          id BIGSERIAL PRIMARY KEY,
          tg_user_id BIGINT NOT NULL,
          tg_username TEXT,
          plan TEXT NOT NULL,
          scope TEXT NOT NULL,
          total INT NOT NULL,
          part INT NOT NULL,
          parts INT NOT NULL,
          stars INT NOT NULL,
          charge_id TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'paid',
          payment_charge TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_club_payment_parts_user ON club_payment_parts(tg_user_id, status)`;
      await s`CREATE INDEX IF NOT EXISTS idx_club_payment_parts_payment ON club_payment_parts(payment_charge)`;
      // 0 = nothing sent, 1 = "ends soon" sent, 2 = "ended" sent. Reset on extension.
      await s`ALTER TABLE club_access ADD COLUMN IF NOT EXISTS reminder_stage INT NOT NULL DEFAULT 0`;
      await s`CREATE INDEX IF NOT EXISTS idx_club_access_expires ON club_access(expires_at)`;
      // Audit trail of every manual change and refund: who, whom, what, until when.
      await s`
        CREATE TABLE IF NOT EXISTS club_access_log (
          id BIGSERIAL PRIMARY KEY,
          tg_user_id BIGINT NOT NULL,
          scope TEXT NOT NULL,
          action TEXT NOT NULL,
          source TEXT,
          days INT,
          expires_at TIMESTAMPTZ,
          actor_id BIGINT,
          actor TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_club_access_log_user ON club_access_log(tg_user_id, scope, created_at DESC)`;
      // Access granted before per-city access existed covered every city.
      const [old] = await s<{ t: string | null }[]>`SELECT to_regclass('club_members')::text AS t`;
      if (old?.t) {
        await s`
          INSERT INTO club_access (tg_user_id, scope, tg_username, expires_at)
          SELECT tg_user_id, 'all', tg_username, expires_at FROM club_members
          ON CONFLICT (tg_user_id, scope) DO NOTHING`;
      }
    })().catch((e) => {
      _clubSchema = null;
      throw e;
    });
  }
  return _clubSchema;
}

export type AccessGrant = { scope: AccessScope; expiresAt: string };

export type ManualOrderStatus = "pending" | "paid" | "rejected" | "expired";

export type ClubManualOrder = {
  id: string;
  userId: number;
  username: string | null;
  plan: ClubPlan;
  scope: AccessScope;
  method: ManualPaymentMethod;
  amount: string;
  details: string;
  status: ManualOrderStatus;
  expiresAt: string;
};

type ManualOrderRow = {
  id: string;
  tg_user_id: number;
  tg_username: string | null;
  plan: string;
  scope: string;
  method: string;
  amount: string;
  details: string;
  status: ManualOrderStatus;
  expires_at: Date;
  created_at: Date;
};

function mapManualOrder(row: ManualOrderRow): ClubManualOrder | null {
  const plan = getPlan(row.plan);
  if (!plan || !MANUAL_PAYMENT_METHODS.includes(row.method as ManualPaymentMethod)) return null;
  return {
    id: row.id,
    userId: Number(row.tg_user_id),
    username: row.tg_username,
    plan,
    scope: row.scope,
    method: row.method as ManualPaymentMethod,
    amount: row.amount,
    details: row.details,
    status: row.status,
    expiresAt: new Date(row.expires_at).toISOString(),
  };
}

export function manualOrderKeyboard(orderId: string) {
  return {
    inline_keyboard: [
      [
        { text: "✅ Подтвердить оплату", callback_data: `club:order:approve:${orderId}` },
        { text: "✖ Отклонить", callback_data: `club:order:deny:${orderId}` },
      ],
    ],
  };
}

export async function createManualOrder(input: {
  userId: number;
  username?: string | null;
  plan: ClubPlan;
  scope: AccessScope;
  method: ManualPaymentMethod;
}): Promise<(ClubManualOrder & { created: boolean }) | null> {
  await ensureClubSchema();
  const settings = dbAvailable() ? await getSettings() : {};
  const rates =
    input.method === "btc" || input.method === "eth" ? await cryptoRates() : ({} as CryptoRates);
  const amount = manualClubAmount(input.method, input.plan, input.scope, settings, rates);
  const details = manualClubDetails(input.method, settings);
  if (!amount || !details) return null;
  // The Mini App may retry a request while the first one is still in flight.
  // There is deliberately no schema change here, so serialise the lookup and
  // insert with the same advisory-lock pattern used for access extensions.
  return await sql().begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${[
      "club:manual",
      input.userId,
      input.plan.id,
      input.scope,
      input.method,
    ].join(":")}, 0))`;
    const [existing] = await tx<ManualOrderRow[]>`
      SELECT id, tg_user_id, tg_username, plan, scope, method, amount, details, status, created_at, expires_at
      FROM club_manual_orders
      WHERE tg_user_id = ${input.userId} AND plan = ${input.plan.id} AND scope = ${input.scope}
        AND method = ${input.method} AND status = 'pending' AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`;
    // created: false tells the caller the managers already have this order.
    if (existing) {
      const order = mapManualOrder(existing);
      return order && { ...order, created: false };
    }
    const [row] = await tx<ManualOrderRow[]>`
      INSERT INTO club_manual_orders ${tx({
        tg_user_id: input.userId,
        tg_username: input.username ?? null,
        plan: input.plan.id,
        scope: input.scope,
        method: input.method,
        amount,
        details,
      })}
      RETURNING id, tg_user_id, tg_username, plan, scope, method, amount, details, status, expires_at`;
    const order = row ? mapManualOrder(row) : null;
    return order && { ...order, created: true };
  });
}

export type ManualOrderDecision =
  | { kind: "not_found" | "already_done" | "expired" }
  | { kind: "rejected"; order: ClubManualOrder }
  | { kind: "approved"; order: ClubManualOrder; expiresAt: Date };

export async function approveManualOrder(
  orderId: string,
  adminId: number,
): Promise<ManualOrderDecision> {
  await ensureClubSchema();
  return await sql().begin(async (tx) => {
    const [row] = await tx<ManualOrderRow[]>`
      SELECT id, tg_user_id, tg_username, plan, scope, method, amount, details, status, created_at, expires_at
      FROM club_manual_orders WHERE id = ${orderId} FOR UPDATE`;
    if (!row) return { kind: "not_found" };
    if (row.status !== "pending") return { kind: "already_done" };
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await tx`UPDATE club_manual_orders SET status = 'expired', updated_at = now() WHERE id = ${orderId}`;
      return { kind: "expired" };
    }
    const plan = getPlan(row.plan);
    if (!plan) return { kind: "already_done" };
    const expiresAt = await extendAccess(
      tx,
      Number(row.tg_user_id),
      row.scope,
      plan.days,
      row.tg_username,
    );
    await tx`
      UPDATE club_manual_orders SET status = 'paid', approved_by = ${adminId}, updated_at = now()
      WHERE id = ${orderId}`;
    const order = mapManualOrder(row);
    return order
      ? { kind: "approved", order: { ...order, status: "paid" }, expiresAt }
      : { kind: "already_done" };
  });
}

export async function rejectManualOrder(
  orderId: string,
  adminId: number,
): Promise<ManualOrderDecision> {
  await ensureClubSchema();
  return await sql().begin(async (tx) => {
    const [row] = await tx<ManualOrderRow[]>`
      SELECT id, tg_user_id, tg_username, plan, scope, method, amount, details, status, created_at, expires_at
      FROM club_manual_orders WHERE id = ${orderId} FOR UPDATE`;
    if (!row) return { kind: "not_found" };
    if (row.status !== "pending") return { kind: "already_done" };
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await tx`UPDATE club_manual_orders SET status = 'expired', updated_at = now() WHERE id = ${orderId}`;
      return { kind: "expired" };
    }
    await tx`
      UPDATE club_manual_orders SET status = 'rejected', approved_by = ${adminId}, updated_at = now()
      WHERE id = ${orderId}`;
    const order = mapManualOrder(row);
    return order
      ? { kind: "rejected", order: { ...order, status: "rejected" } }
      : { kind: "already_done" };
  });
}

export async function listManualOrders(
  status: ManualOrderStatus = "pending",
  limit = 30,
): Promise<ClubManualOrder[]> {
  await ensureClubSchema();
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);
  const rows = await sql()<ManualOrderRow[]>`
    SELECT id, tg_user_id, tg_username, plan, scope, method, amount, details, status, created_at, expires_at
    FROM club_manual_orders
    WHERE status = ${status} AND (status <> 'pending' OR expires_at > now())
    ORDER BY created_at ASC LIMIT ${safeLimit}`;
  return rows.map(mapManualOrder).filter((order): order is ClubManualOrder => !!order);
}

export type AdminOrderRow = ClubManualOrder & {
  createdAt: string;
  receiptKind: string | null;
  receiptRef: string | null;
  receiptAt: string | null;
};

/** Pending, unexpired orders for the web admin, those with a receipt first. */
export async function listPendingOrdersForAdmin(limit = 50): Promise<AdminOrderRow[]> {
  await ensureClubSchema();
  const rows = await sql()<
    (ManualOrderRow & {
      receipt_kind: string | null;
      receipt_file_id: string | null;
      receipt_at: Date | null;
    })[]
  >`
    SELECT id, tg_user_id, tg_username, plan, scope, method, amount, details, status,
      created_at, expires_at, receipt_kind, receipt_file_id, receipt_at
    FROM club_manual_orders
    WHERE status = 'pending' AND expires_at > now()
    ORDER BY (receipt_at IS NULL), receipt_at, created_at LIMIT ${limit}`;
  return rows.flatMap((r) => {
    const o = mapManualOrder(r);
    return o
      ? [
          {
            ...o,
            createdAt: new Date(r.created_at).toISOString(),
            receiptKind: r.receipt_kind,
            // A transaction hash is shown; a Telegram file id stays on the server.
            receiptRef: r.receipt_file_id?.startsWith("tx:") ? r.receipt_file_id.slice(3) : null,
            receiptAt: r.receipt_at ? new Date(r.receipt_at).toISOString() : null,
          },
        ]
      : [];
  });
}

/** The Telegram file id of an order's receipt photo or PDF, for the admin's screen. */
export async function receiptFileId(
  orderId: string,
): Promise<{ fileId: string; kind: string } | null> {
  await ensureClubSchema();
  const [r] = await sql()<{ receipt_file_id: string | null; receipt_kind: string | null }[]>`
    SELECT receipt_file_id, receipt_kind FROM club_manual_orders WHERE id = ${orderId}`;
  if (!r?.receipt_file_id || !r.receipt_kind || r.receipt_kind === "tx") return null;
  return { fileId: r.receipt_file_id, kind: r.receipt_kind };
}

/** The guest's newest unpaid, unexpired order: a photo or PDF they send is its receipt. */
export async function pendingOrderFor(userId: number): Promise<ClubManualOrder | null> {
  await ensureClubSchema();
  const [row] = await sql()<ManualOrderRow[]>`
    SELECT id, tg_user_id, tg_username, plan, scope, method, amount, details, status, created_at, expires_at
    FROM club_manual_orders
    WHERE tg_user_id = ${userId} AND status = 'pending' AND expires_at > now()
    ORDER BY created_at DESC LIMIT 1`;
  return row ? mapManualOrder(row) : null;
}

/** Remember that a guest opened a Stars invoice (best effort). */
export async function noteCheckout(
  userId: number,
  plan: ClubPlan,
  scope: AccessScope,
): Promise<void> {
  if (!dbAvailable()) return;
  try {
    await ensureClubSchema();
    await sql()`
      INSERT INTO club_checkout_intents (tg_user_id, plan, scope)
      VALUES (${userId}, ${plan.id}, ${scope})`;
  } catch (e) {
    console.warn("[club] checkout intent not saved:", (e as Error).message);
  }
}

export type AbandonedCheckout = { userId: number; plan: ClubPlan; scope: AccessScope };

/**
 * Guests who opened an invoice over an hour ago (but within two days) and paid
 * nothing since: each returned once, at most once a week per guest. Anyone who
 * has since paid, got access or placed a manual order is left alone.
 */
export async function takeAbandonedCheckouts(limit = 50): Promise<AbandonedCheckout[]> {
  await ensureClubSchema();
  const rows = await sql()<{ tg_user_id: string; plan: string; scope: string }[]>`
    WITH latest AS (
      SELECT DISTINCT ON (tg_user_id) id, tg_user_id, plan, scope, created_at
      FROM club_checkout_intents
      WHERE created_at < now() - interval '1 hour' AND created_at > now() - interval '2 days'
      ORDER BY tg_user_id, created_at DESC
    ), due AS (
      SELECT l.* FROM latest l
      WHERE NOT EXISTS (
          SELECT 1 FROM club_checkout_intents n
          WHERE n.tg_user_id = l.tg_user_id AND n.nudged_at > now() - interval '7 days')
        AND NOT EXISTS (
          SELECT 1 FROM club_payments p
          WHERE p.tg_user_id = l.tg_user_id AND p.created_at > l.created_at - interval '1 hour')
        AND NOT EXISTS (
          SELECT 1 FROM club_access a
          WHERE a.tg_user_id = l.tg_user_id AND a.updated_at > l.created_at - interval '1 hour')
        AND NOT EXISTS (
          SELECT 1 FROM club_manual_orders m
          WHERE m.tg_user_id = l.tg_user_id AND m.created_at > l.created_at - interval '1 hour')
        AND NOT EXISTS (
          SELECT 1 FROM club_payment_parts pp
          WHERE pp.tg_user_id = l.tg_user_id AND pp.created_at > l.created_at - interval '1 hour')
      ORDER BY l.created_at LIMIT ${limit}
    )
    UPDATE club_checkout_intents c SET nudged_at = now()
    FROM due WHERE c.id = due.id
    RETURNING c.tg_user_id, c.plan, c.scope`;
  return rows.flatMap((r) => {
    const plan = getPlan(r.plan);
    return plan && isValidScope(r.scope)
      ? [{ userId: Number(r.tg_user_id), plan, scope: r.scope }]
      : [];
  });
}

/**
 * Orders that lapsed in the last two days without a receipt or a decision,
 * each returned once, unless the guest has since got access another way.
 */
export async function takeLapsedOrders(limit = 50): Promise<ClubManualOrder[]> {
  await ensureClubSchema();
  const rows = await sql()<(ManualOrderRow & { paid_otherwise: boolean })[]>`
    UPDATE club_manual_orders o SET lapse_notified_at = now()
    WHERE o.id IN (
      SELECT id FROM club_manual_orders
      WHERE status = 'pending' AND receipt_at IS NULL AND lapse_notified_at IS NULL
        AND expires_at < now() AND expires_at > now() - interval '2 days'
      ORDER BY expires_at LIMIT ${limit}
      FOR UPDATE SKIP LOCKED)
    RETURNING o.id, o.tg_user_id, o.tg_username, o.plan, o.scope, o.method, o.amount,
      o.details, o.status, o.created_at, o.expires_at,
      EXISTS (
        SELECT 1 FROM club_access a
        WHERE a.tg_user_id = o.tg_user_id AND a.scope IN (o.scope, 'all')
          AND a.expires_at > now() AND a.updated_at > o.created_at
      ) AS paid_otherwise`;
  return rows
    .filter((r) => !r.paid_otherwise)
    .map((r) => mapManualOrder(r))
    .filter((o): o is ClubManualOrder => !!o);
}

/** Minutes a guest's receipt may wait for a manager before managers are reminded. */
export const RECEIPT_WAIT_MIN = 30;

/** Orders whose receipt has waited RECEIPT_WAIT_MIN with no decision; each returned once. */
export async function takeUncheckedReceipts(limit = 20): Promise<ClubManualOrder[]> {
  await ensureClubSchema();
  const rows = await sql()<ManualOrderRow[]>`
    UPDATE club_manual_orders SET receipt_nudged_at = now()
    WHERE id IN (
      SELECT id FROM club_manual_orders
      WHERE status = 'pending' AND receipt_at IS NOT NULL AND receipt_nudged_at IS NULL
        AND receipt_at < now() - make_interval(mins => ${RECEIPT_WAIT_MIN})
        AND expires_at > now()
      ORDER BY receipt_at LIMIT ${limit}
      FOR UPDATE SKIP LOCKED)
    RETURNING id, tg_user_id, tg_username, plan, scope, method, amount, details, status,
      created_at, expires_at`;
  return rows.map((r) => mapManualOrder(r)).filter((o): o is ClubManualOrder => !!o);
}

/** Hours after which an unpaid order with no receipt gets its one reminder. */
export const UNPAID_NUDGE_HOURS = 2;

/**
 * Pending orders with no receipt, older than UNPAID_NUDGE_HOURS and still
 * valid, each returned once (marked as reminded in the same statement). An
 * order whose scope the guest has since paid for another way is skipped.
 */
export async function takeUnpaidOrders(limit = 50): Promise<ClubManualOrder[]> {
  await ensureClubSchema();
  const rows = await sql()<(ManualOrderRow & { paid_otherwise: boolean })[]>`
    UPDATE club_manual_orders o SET nudged_at = now()
    WHERE o.id IN (
      SELECT id FROM club_manual_orders
      WHERE status = 'pending' AND receipt_at IS NULL AND nudged_at IS NULL
        AND created_at < now() - make_interval(hours => ${UNPAID_NUDGE_HOURS})
        AND expires_at > now() + interval '1 hour'
      ORDER BY created_at LIMIT ${limit}
      FOR UPDATE SKIP LOCKED)
    RETURNING o.id, o.tg_user_id, o.tg_username, o.plan, o.scope, o.method, o.amount,
      o.details, o.status, o.created_at, o.expires_at,
      EXISTS (
        SELECT 1 FROM club_access a
        WHERE a.tg_user_id = o.tg_user_id AND a.scope IN (o.scope, 'all')
          AND a.expires_at > now() AND a.updated_at > o.created_at
      ) AS paid_otherwise`;
  return rows
    .filter((r) => !r.paid_otherwise)
    .map((r) => mapManualOrder(r))
    .filter((o): o is ClubManualOrder => !!o);
}

/** Keep the latest receipt on the order; returns false when it is no longer pending. */
export async function attachReceipt(
  orderId: string,
  fileId: string,
  kind: string,
  unique: string | null = null,
): Promise<boolean> {
  await ensureClubSchema();
  const rows = await sql()`
    UPDATE club_manual_orders
    SET receipt_file_id = ${fileId}, receipt_kind = ${kind}, receipt_at = now(),
        receipt_unique = ${unique},
        expires_at = GREATEST(expires_at, now() + interval '24 hours'), updated_at = now()
    WHERE id = ${orderId} AND status = 'pending'
    RETURNING id`;
  return rows.length > 0;
}

export type ReceiptReuse = { orderId: string; userId: number; status: ManualOrderStatus };

/**
 * Other orders that carry the very same receipt file or transaction hash. A
 * screenshot of one real transfer forwarded by a friend, or one hash sent
 * from two accounts, would otherwise open access twice for one payment.
 */
export async function findReceiptReuse(orderId: string, unique: string): Promise<ReceiptReuse[]> {
  await ensureClubSchema();
  const rows = await sql()<{ id: string; tg_user_id: string; status: ManualOrderStatus }[]>`
    SELECT id, tg_user_id, status FROM club_manual_orders
    WHERE receipt_unique = ${unique} AND id <> ${orderId}
    ORDER BY (status = 'paid') DESC, created_at DESC
    LIMIT 3`;
  return rows.map((r) => ({ orderId: r.id, userId: Number(r.tg_user_id), status: r.status }));
}

/** Manager-facing warning for a reused receipt, or null when it is new. */
export function receiptReuseWarning(reuse: ReceiptReuse[], kind: "tx" | "file"): string | null {
  if (!reuse.length) return null;
  const what = kind === "tx" ? "Этот хеш транзакции" : "Эта же квитанция (тот же файл)";
  const list = reuse
    .map(
      (r) =>
        `${orderCode(r.orderId)} от ${r.userId} (${
          r.status === "paid" ? "уже подтверждён" : r.status === "pending" ? "ждёт" : "закрыт"
        })`,
    )
    .join(", ");
  return `⚠️ ${what} уже приходил(а) к другому заказу: ${list}. Одна оплата не открывает доступ дважды: сверьте поступление по сумме и времени.`;
}

/** Short code for the transfer comment, e.g. RP-3F9A1C. */
export function orderCode(orderId: string): string {
  return "RP-" + orderId.replace(/-/g, "").slice(0, 6).toUpperCase();
}

/** A pending order of this guest by id (from the app's "send the receipt" link). */
export async function getGuestManualOrder(
  orderId: string,
  userId: number,
): Promise<ClubManualOrder | null> {
  await ensureClubSchema();
  const [row] = await sql()<ManualOrderRow[]>`
    SELECT id, tg_user_id, tg_username, plan, scope, method, amount, details, status, created_at, expires_at
    FROM club_manual_orders
    WHERE id = ${orderId} AND tg_user_id = ${userId}
    LIMIT 1`;
  return row ? mapManualOrder(row) : null;
}

type OrderLocale = "ru" | "en" | "ar";

const ORDER_TEXT = {
  ru: {
    title: "💳 Оплата доступа в закрытый каталог",
    access: "Доступ",
    method: "Способ",
    amount: "Сумма",
    order: "Заявка",
    bank: "Реквизиты",
    wallet: "Адрес кошелька",
    rubCode: (c: string) => `В комментарии к переводу укажите код <code>${c}</code>.`,
    cryptoCode: (c: string) =>
      `Код заявки: <code>${c}</code>. Переводите точную сумму в указанной сети.`,
    rubProof: "После оплаты пришлите сюда <b>фото или PDF квитанции</b> одним сообщением. ",
    cryptoProof: "После оплаты пришлите сюда <b>хеш транзакции</b> или скриншот перевода. ",
    check: "Менеджер проверит поступление и откроет доступ.",
    note: "Оплата открывает только просмотр анкет закрытого каталога (18+), не встречи и не услуги.",
    all: "все города",
    plans: { month: "30 дней", year: "12 месяцев", forever: "навсегда" },
    rub: "Рубли",
    crypto: "Криптовалюта",
  },
  en: {
    title: "💳 Payment for the private catalogue",
    access: "Access",
    method: "Method",
    amount: "Amount",
    order: "Order",
    bank: "Payment details",
    wallet: "Wallet address",
    rubCode: (c: string) => `Put the code <code>${c}</code> in the transfer comment.`,
    cryptoCode: (c: string) =>
      `Order code: <code>${c}</code>. Send the exact amount on the network shown.`,
    rubProof: "After paying, send a <b>photo or PDF of the receipt</b> here in one message. ",
    cryptoProof:
      "After paying, send the <b>transaction hash</b> or a screenshot of the transfer here. ",
    check: "A manager will check the payment and open access.",
    note: "Payment opens viewing of private catalogue profiles only (18+), not meetings or services.",
    all: "all cities",
    plans: { month: "30 days", year: "12 months", forever: "forever" },
    rub: "Roubles",
    crypto: "Cryptocurrency",
  },
  ar: {
    title: "💳 الدفع مقابل الوصول إلى الكتالوج الخاص",
    access: "الوصول",
    method: "طريقة الدفع",
    amount: "المبلغ",
    order: "الطلب",
    bank: "بيانات التحويل",
    wallet: "عنوان المحفظة",
    rubCode: (c: string) => `اكتب الرمز <code>${c}</code> في تعليق التحويل.`,
    cryptoCode: (c: string) =>
      `رمز الطلب: <code>${c}</code>. حوّل المبلغ بالضبط على الشبكة المحددة.`,
    rubProof: "بعد الدفع أرسل هنا <b>صورة أو ملف PDF للإيصال</b> في رسالة واحدة. ",
    cryptoProof: "بعد الدفع أرسل هنا <b>رمز المعاملة (hash)</b> أو لقطة شاشة للتحويل. ",
    check: "سيتحقق المدير من وصول الدفعة ويفتح الوصول.",
    note: "الدفع يفتح مشاهدة ملفات الكتالوج الخاص فقط (18+)، وليس لقاءات أو خدمات.",
    all: "جميع المدن",
    plans: { month: "30 يومًا", year: "12 شهرًا", forever: "دائم" },
    rub: "روبل",
    crypto: "عملة مشفرة",
  },
} as const;

/**
 * What the guest is sent for an order: access, amount, payment details, code
 * and receipt hint. The guest is the payer, so the details are shown in full,
 * exactly as the app shows them.
 */
export function manualOrderClientText(
  order: ClubManualOrder,
  esc: (s: string) => string,
  locale: OrderLocale = "ru",
): string {
  const t = ORDER_TEXT[locale] ?? ORDER_TEXT.ru;
  const scope =
    order.scope === ALL_CITIES ? t.all : (getCity(order.scope)?.[locale] ?? order.scope);
  const method =
    order.method === "rub"
      ? t.rub
      : order.method === "crypto"
        ? t.crypto
        : MANUAL_METHOD_LABEL[order.method];
  const code = orderCode(order.id);
  return [
    `<b>${t.title}</b>`,
    "",
    `${t.access}: <b>${esc(scope)} · ${esc(t.plans[order.plan.id] ?? order.plan.label)}</b>`,
    `${t.method}: <b>${esc(method)}</b>`,
    `${t.amount}: <b>${esc(order.amount)}</b>`,
    `${t.order}: <code>${esc(order.id)}</code>`,
    "",
    `<b>${order.method === "rub" ? t.bank : t.wallet}</b>`,
    esc(order.details),
    "",
    order.method === "rub" ? t.rubCode(code) : t.cryptoCode(code),
    (order.method === "rub" ? t.rubProof : t.cryptoProof) + t.check,
    "",
    t.note,
  ].join("\n");
}

/** Scopes the user can view right now (unexpired), longest first. */
export async function getAccess(userId: number): Promise<AccessGrant[]> {
  if (!dbAvailable()) return [];
  await ensureClubSchema();
  const rows = await sql()<{ scope: string; expires_at: Date }[]>`
    SELECT scope, expires_at FROM club_access
    WHERE tg_user_id = ${userId} AND expires_at > now()
    ORDER BY (scope = 'all') DESC, expires_at DESC`;
  return rows.map((r) => ({ scope: r.scope, expiresAt: new Date(r.expires_at).toISOString() }));
}

/** Whether the user already has this scope forever, directly or through all cities. */
export async function ownsForever(
  userId: number | undefined,
  scope: AccessScope,
): Promise<boolean> {
  if (!userId || !dbAvailable()) return false;
  return (await getAccess(userId)).some(
    (g) => isForever(g.expiresAt) && (g.scope === ALL_CITIES || g.scope === scope),
  );
}

/** Whether these grants open a profile in one or more assigned cities. */
export function canView(grants: AccessGrant[], citySlug: string | string[]): boolean {
  const cities = Array.isArray(citySlug) ? citySlug : [citySlug];
  return grants.some((g) => {
    // The empty expiry is reserved for the trusted admin override used by the
    // server-side closed catalogue. User grants always carry an ISO expiry.
    const active =
      !g.expiresAt ||
      (Number.isFinite(Date.parse(g.expiresAt)) && Date.parse(g.expiresAt) > Date.now());
    return active && (g.scope === ALL_CITIES || cities.includes(g.scope));
  });
}

/**
 * Serialise every change to one user's scope. A row lock alone is not enough:
 * two first-time purchases (or a purchase and a manager's grant) would both see
 * no row, both start from now, and one of the paid periods would be lost.
 */
async function lockScope(tx: TransactionSql, userId: number, scope: AccessScope): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`club:${userId}:${scope}`}, 0))`;
}

export async function extendAccess(
  tx: TransactionSql,
  userId: number,
  scope: AccessScope,
  days: number,
  username?: string | null,
): Promise<Date> {
  await lockScope(tx, userId, scope);
  const [cur] = await tx<{ expires_at: Date }[]>`
    SELECT expires_at FROM club_access
    WHERE tg_user_id = ${userId} AND scope = ${scope} FOR UPDATE`;
  const expires = extendExpiry(cur ? new Date(cur.expires_at) : null, days);
  await tx`
    INSERT INTO club_access ${tx({
      tg_user_id: userId,
      scope,
      tg_username: username ?? null,
      expires_at: expires,
    })}
    ON CONFLICT (tg_user_id, scope) DO UPDATE SET
      expires_at = EXCLUDED.expires_at,
      tg_username = COALESCE(EXCLUDED.tg_username, club_access.tg_username),
      reminder_stage = 0,
      updated_at = now()`;
  return expires;
}

/** Who made a manual change, for the audit trail. */
export type Actor = { id?: number; username?: string; first_name?: string } | null;

export function actorLabel(a: Actor): string {
  if (!a) return "система";
  return a.username ? `@${a.username}` : a.first_name || String(a.id ?? "админ");
}

export async function logAccess(
  tx: TransactionSql,
  e: {
    userId: number;
    scope: AccessScope;
    action: "grant" | "revoke" | "refund";
    source?: string;
    days?: number | null;
    expiresAt?: Date | null;
    actor?: Actor;
  },
): Promise<void> {
  await tx`
    INSERT INTO club_access_log ${tx({
      tg_user_id: e.userId,
      scope: e.scope,
      action: e.action,
      source: e.source ?? null,
      days: e.days ?? null,
      expires_at: e.expiresAt ?? null,
      actor_id: e.actor?.id ?? null,
      actor: actorLabel(e.actor ?? null),
    })}`;
}

/** End access early (a manager's decision). Returns how many scopes were closed. */
export async function revokeAccess(
  userId: number,
  scope?: AccessScope,
  actor: Actor = null,
): Promise<number> {
  await ensureClubSchema();
  return await sql().begin(async (tx) => {
    const rows = scope
      ? await tx<{ scope: string }[]>`
          UPDATE club_access SET expires_at = now(), reminder_stage = 2, updated_at = now()
          WHERE tg_user_id = ${userId} AND scope = ${scope} AND expires_at > now()
          RETURNING scope`
      : await tx<{ scope: string }[]>`
          UPDATE club_access SET expires_at = now(), reminder_stage = 2, updated_at = now()
          WHERE tg_user_id = ${userId} AND expires_at > now()
          RETURNING scope`;
    for (const r of rows) {
      await logAccess(tx, { userId, scope: r.scope, action: "revoke", source: "command", actor });
    }
    return rows.length;
  });
}

export type ActiveGrantRow = {
  tg_user_id: number;
  tg_username: string | null;
  scope: string;
  expires_at: Date;
};

/** Everyone with open access right now, soonest expiry first. */
export async function listActiveGrants(limit = 30): Promise<ActiveGrantRow[]> {
  await ensureClubSchema();
  return await sql()<ActiveGrantRow[]>`
    SELECT tg_user_id, tg_username, scope, expires_at FROM club_access
    WHERE expires_at > now() ORDER BY expires_at ASC LIMIT ${limit}`;
}

export type Reminder = {
  kind: "soon" | "ended" | "winback";
  userId: number;
  scope: AccessScope;
  expiresAt: Date;
};

/** How long before the end the "ends soon" reminder goes out. */
export const REMIND_BEFORE_DAYS = 3;

/**
 * Claim the reminders that are due and mark them sent in the same statement,
 * so a reminder goes out at most once even if two sweeps overlap. "Ended" is
 * only sent for access that ended within the last two days (no old spam).
 */
export async function takeDueReminders(): Promise<Reminder[]> {
  await ensureClubSchema();
  const s = sql();
  const soon = await s<{ tg_user_id: number; scope: string; expires_at: Date }[]>`
    UPDATE club_access SET reminder_stage = 1
    WHERE reminder_stage = 0 AND expires_at > now()
      AND expires_at <= now() + make_interval(days => ${REMIND_BEFORE_DAYS})
    RETURNING tg_user_id, scope, expires_at`;
  const ended = await s<{ tg_user_id: number; scope: string; expires_at: Date }[]>`
    UPDATE club_access SET reminder_stage = 2
    WHERE reminder_stage < 2 AND expires_at <= now() AND expires_at > now() - interval '2 days'
    RETURNING tg_user_id, scope, expires_at`;
  const map =
    (kind: Reminder["kind"]) => (r: { tg_user_id: number; scope: string; expires_at: Date }) => ({
      kind,
      userId: Number(r.tg_user_id),
      scope: r.scope,
      expiresAt: new Date(r.expires_at),
    });
  // A week after the end, one more note (stage 3), only when nothing renewed it.
  const winback = await s<{ tg_user_id: number; scope: string; expires_at: Date }[]>`
    UPDATE club_access SET reminder_stage = 3
    WHERE reminder_stage = 2 AND expires_at <= now() - interval '7 days'
      AND expires_at > now() - interval '14 days'
    RETURNING tg_user_id, scope, expires_at`;
  return [...soon.map(map("soon")), ...ended.map(map("ended")), ...winback.map(map("winback"))];
}

export type RecordedPayment = { duplicate: boolean; expiresAt: Date | null };

/**
 * Store a successful payment and extend that scope's access in one transaction.
 * Idempotent on Telegram's charge id: a re-delivered update changes nothing.
 */
type PaymentInput = {
  userId: number;
  username?: string | null;
  plan: ClubPlan;
  scope: AccessScope;
  stars: number;
  chargeId: string;
  provider?: "stars" | "nowpayments";
  amount?: string | null;
};

export async function recordPayment(p: PaymentInput): Promise<RecordedPayment> {
  await ensureClubSchema();
  return await sql().begin((tx) => recordPaymentTx(tx, p));
}

async function recordPaymentTx(tx: TransactionSql, p: PaymentInput): Promise<RecordedPayment> {
  await lockScope(tx, p.userId, p.scope);
  const [cur] = await tx<{ expires_at: Date }[]>`
    SELECT expires_at FROM club_access
    WHERE tg_user_id = ${p.userId} AND scope = ${p.scope} FOR UPDATE`;
  const inserted = await tx`
    INSERT INTO club_payments ${tx({
      tg_user_id: p.userId,
      tg_username: p.username ?? null,
      plan: p.plan.id,
      scope: p.scope,
      days: p.plan.days,
      stars: p.stars,
      charge_id: p.chargeId,
      provider: p.provider ?? "stars",
      amount: p.amount ?? null,
      access_before_expires_at: cur?.expires_at ?? null,
    })}
    ON CONFLICT (charge_id) DO NOTHING
    RETURNING id`;
  if (inserted.length === 0) return { duplicate: true, expiresAt: null };
  const expires = await extendAccess(tx, p.userId, p.scope, p.plan.days, p.username);
  await tx`
    UPDATE club_payments SET access_after_expires_at = ${expires}
    WHERE charge_id = ${p.chargeId}`;
  return { duplicate: false, expiresAt: expires };
}

// ---- prices paid in several Stars invoices ----

/** Charge id of the club_payments row a completed set of parts became. */
export const SPLIT_CHARGE_PREFIX = "split:";

export type PartProgress = {
  plan: ClubPlan;
  scope: AccessScope;
  /** The whole price in Stars. */
  total: number;
  parts: number;
  /** Part numbers already paid, ascending. */
  paid: number[];
};

/** The first part still to pay in a set. */
export function nextPart(p: Pick<PartProgress, "parts" | "paid">): number {
  for (let i = 1; i <= p.parts; i++) if (!p.paid.includes(i)) return i;
  return p.parts;
}

/** Sets a guest started paying and hasn't finished, newest first. */
export async function openPartSets(userId: number): Promise<PartProgress[]> {
  await ensureClubSchema();
  const rows = await sql()<
    { plan: string; scope: string; total: number; parts: number; paid: number[] }[]
  >`
    SELECT plan, scope, total, parts, array_agg(DISTINCT part ORDER BY part) AS paid
    FROM club_payment_parts
    WHERE tg_user_id = ${userId} AND status = 'paid'
    GROUP BY plan, scope, total, parts
    ORDER BY max(created_at) DESC`;
  return rows.flatMap((r) => {
    const plan = getPlan(r.plan);
    return plan && isValidScope(r.scope)
      ? [{ plan, scope: r.scope, total: r.total, parts: r.parts, paid: r.paid.map(Number) }]
      : [];
  });
}

/**
 * The plan a new purchase is made on. Only access forever is sold; a button
 * for 30 days or 12 months left in an old chat opens the "forever" purchase.
 * Invoices and orders already issued are honoured through getPlan instead.
 */
export function offeredPlan(id: string): ClubPlan | undefined {
  const plan = getPlan(id);
  if (!plan) return undefined;
  return CLUB_PLANS.includes(plan) ? plan : FOREVER_PLAN;
}

/** offeredPlan, except that an unfinished set of Stars parts for an old plan is finished on it. */
export async function planToSell(
  id: string,
  userId: number,
  scope: AccessScope,
): Promise<ClubPlan | undefined> {
  const plan = getPlan(id);
  if (!plan || CLUB_PLANS.includes(plan)) return plan;
  const open = dbAvailable() ? await openPartSet(userId, plan, scope).catch(() => null) : null;
  return open ? plan : FOREVER_PLAN;
}

/** The unfinished set for this plan and scope, if any: the guest goes on with it. */
export async function openPartSet(
  userId: number,
  plan: ClubPlan,
  scope: AccessScope,
): Promise<PartProgress | null> {
  return (
    (await openPartSets(userId)).find((s) => s.plan.id === plan.id && s.scope === scope) ?? null
  );
}

export type RecordedPart =
  | { kind: "duplicate" }
  /** That part was already paid: the second payment should go back. */
  | { kind: "extra" }
  | { kind: "partial"; paid: number[]; parts: number; next: number }
  | { kind: "complete"; expiresAt: Date; chargeId: string };

/**
 * Store one paid part. The last part of a set turns the whole set into one
 * payment (stars = the whole price) and opens access, in the same transaction.
 * Idempotent on Telegram's charge id.
 */
export async function recordPaymentPart(p: {
  userId: number;
  username?: string | null;
  plan: ClubPlan;
  scope: AccessScope;
  total: number;
  part: number;
  parts: number;
  stars: number;
  chargeId: string;
}): Promise<RecordedPart> {
  await ensureClubSchema();
  return await sql().begin(async (tx): Promise<RecordedPart> => {
    await lockScope(tx, p.userId, p.scope);
    const set = () => tx`
      tg_user_id = ${p.userId} AND plan = ${p.plan.id} AND scope = ${p.scope}
      AND total = ${p.total} AND parts = ${p.parts} AND status = 'paid'`;
    const [already] = await tx<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM club_payment_parts WHERE ${set()} AND part = ${p.part}`;
    const inserted = await tx`
      INSERT INTO club_payment_parts ${tx({
        tg_user_id: p.userId,
        tg_username: p.username ?? null,
        plan: p.plan.id,
        scope: p.scope,
        total: p.total,
        part: p.part,
        parts: p.parts,
        stars: p.stars,
        charge_id: p.chargeId,
        status: already?.n ? "extra" : "paid",
      })}
      ON CONFLICT (charge_id) DO NOTHING
      RETURNING id`;
    if (inserted.length === 0) return { kind: "duplicate" };
    if (already?.n) return { kind: "extra" };
    const rows = await tx<{ part: number }[]>`
      SELECT DISTINCT part FROM club_payment_parts WHERE ${set()} ORDER BY part`;
    const paid = rows.map((r) => Number(r.part));
    if (paid.length < p.parts) {
      return { kind: "partial", paid, parts: p.parts, next: nextPart({ parts: p.parts, paid }) };
    }
    const chargeId = SPLIT_CHARGE_PREFIX + p.chargeId;
    await tx`
      UPDATE club_payment_parts SET status = 'used', payment_charge = ${chargeId}
      WHERE ${set()}`;
    const res = await recordPaymentTx(tx, {
      userId: p.userId,
      username: p.username,
      plan: p.plan,
      scope: p.scope,
      stars: p.total,
      chargeId,
      amount: `${fmtParts(p.parts)} ⭐`,
    });
    return { kind: "complete", expiresAt: res.expiresAt ?? new Date(), chargeId };
  });
}

export type PaymentPartRow = {
  tg_user_id: number;
  plan: string;
  scope: string;
  total: number;
  part: number;
  parts: number;
  stars: number;
  charge_id: string;
  status: "paid" | "used" | "extra" | "refunded";
  payment_charge: string | null;
};

/** One part by its Telegram charge id. */
export async function findPaymentPart(chargeId: string): Promise<PaymentPartRow | null> {
  await ensureClubSchema();
  const [row] = await sql()<PaymentPartRow[]>`
    SELECT * FROM club_payment_parts WHERE charge_id = ${chargeId} LIMIT 1`;
  return row ? { ...row, tg_user_id: Number(row.tg_user_id) } : null;
}

/** The parts a completed split payment was made of. */
export async function partsOfPayment(paymentCharge: string): Promise<PaymentPartRow[]> {
  await ensureClubSchema();
  const rows = await sql()<PaymentPartRow[]>`
    SELECT * FROM club_payment_parts WHERE payment_charge = ${paymentCharge} ORDER BY part`;
  return rows.map((r) => ({ ...r, tg_user_id: Number(r.tg_user_id) }));
}

/** Mark one part's Stars as returned; false when unknown or already returned. */
export async function markPartRefunded(chargeId: string): Promise<boolean> {
  await ensureClubSchema();
  const rows = await sql()`
    UPDATE club_payment_parts SET status = 'refunded'
    WHERE charge_id = ${chargeId} AND status <> 'refunded' RETURNING id`;
  return rows.length > 0;
}

/** Grant (or extend) access by hand, e.g. a manager's /grant. Logged with who did it. */
export async function grantAccess(
  userId: number,
  scope: AccessScope,
  days: number,
  username?: string | null,
  actor: Actor = null,
): Promise<Date> {
  await ensureClubSchema();
  return await sql().begin(async (tx) => {
    const expires = await extendAccess(tx, userId, scope, days, username);
    await logAccess(tx, {
      userId,
      scope,
      action: "grant",
      source: "command",
      days,
      expiresAt: expires,
      actor,
    });
    return expires;
  });
}

/** A request already approved this recently is not approved a second time. */
export const REQUEST_GRANT_WINDOW_MIN = 30;

/**
 * One access request per guest per window reaches the managers. Repeated taps
 * only flooded every admin with grant buttons, which is how a free access
 * gets granted by a mis-tap.
 */
const accessRequestLocal = fixedWindowLimiter({
  windowMs: REQUEST_GRANT_WINDOW_MIN * 60_000,
  max: 1,
  maxKeys: 10_000,
});

export async function allowAccessRequest(userId: number, now = Date.now()): Promise<boolean> {
  const key = String(userId);
  if (!accessRequestLocal(key, now)) return false;
  return allowDistributedRateLimit("club-access-request", key, {
    windowMs: REQUEST_GRANT_WINDOW_MIN * 60_000,
    max: 1,
  });
}

export type RequestGrant =
  { granted: true; expiresAt: Date } | { granted: false; by: string; expiresAt: Date | null };

/**
 * Approve a guest's access request from the buttons every admin receives. Each
 * admin gets their own copy of the request, and a double tap sends two
 * callbacks: only the first approval for this user and scope counts.
 */
export async function grantRequestedAccess(
  userId: number,
  scope: AccessScope,
  days: number,
  actor: Actor,
): Promise<RequestGrant> {
  await ensureClubSchema();
  return await sql().begin(async (tx): Promise<RequestGrant> => {
    await lockScope(tx, userId, scope);
    const [prev] = await tx<{ actor: string | null; expires_at: Date | null }[]>`
      SELECT actor, expires_at FROM club_access_log
      WHERE tg_user_id = ${userId} AND scope = ${scope} AND action = 'grant'
        AND source = 'request'
        AND created_at > now() - make_interval(mins => ${REQUEST_GRANT_WINDOW_MIN})
      ORDER BY created_at DESC LIMIT 1`;
    if (prev) {
      return {
        granted: false,
        by: prev.actor ?? "",
        expiresAt: prev.expires_at ? new Date(prev.expires_at) : null,
      };
    }
    const expires = await extendAccess(tx, userId, scope, days);
    await logAccess(tx, {
      userId,
      scope,
      action: "grant",
      source: "request",
      days,
      expiresAt: expires,
      actor,
    });
    return { granted: true, expiresAt: expires };
  });
}

export type AccessLogRow = {
  tg_user_id: number;
  scope: string;
  action: string;
  source: string | null;
  days: number | null;
  expires_at: Date | null;
  actor: string | null;
  created_at: Date;
};

/** Latest manual changes and refunds, newest first (optionally for one user). */
export async function listAccessLog(userId?: number, limit = 20): Promise<AccessLogRow[]> {
  await ensureClubSchema();
  const s = sql();
  return await s<AccessLogRow[]>`
    SELECT tg_user_id, scope, action, source, days, expires_at, actor, created_at
    FROM club_access_log
    ${userId ? s`WHERE tg_user_id = ${userId}` : s``}
    ORDER BY created_at DESC, id DESC LIMIT ${limit}`;
}

export type ClubPaymentRow = {
  tg_user_id: number;
  tg_username: string | null;
  plan: string;
  scope: string;
  days: number;
  stars: number;
  charge_id: string;
  status: "paid" | "refunded";
  provider: string;
  amount: string | null;
  created_at: Date;
};

export async function findPayment(chargeId: string): Promise<ClubPaymentRow | null> {
  await ensureClubSchema();
  const [row] = await sql()<ClubPaymentRow[]>`
    SELECT * FROM club_payments WHERE charge_id = ${chargeId} LIMIT 1`;
  return row ?? null;
}

/**
 * Mark a payment refunded and take its days back from that scope's access.
 * Idempotent: returns false when the payment is unknown or already refunded
 * (the /refund command and Telegram's refunded_payment notice both land here).
 */
export async function markRefunded(chargeId: string, actor: Actor = null): Promise<boolean> {
  await ensureClubSchema();
  return await sql().begin(async (tx) => {
    const [pay] = await tx<
      {
        tg_user_id: string;
        days: number;
        scope: string;
        access_before_expires_at: Date | null;
        access_after_expires_at: Date | null;
        created_at: Date;
      }[]
    >`
      UPDATE club_payments SET status = 'refunded'
      WHERE charge_id = ${chargeId} AND status = 'paid'
      RETURNING tg_user_id, days, scope, access_before_expires_at, access_after_expires_at,
        created_at`;
    if (!pay) return false;
    const userId = Number(pay.tg_user_id);
    await lockScope(tx, userId, pay.scope);
    let acc: { expires_at: Date } | undefined;
    if (pay.access_after_expires_at) {
      // Take back exactly the interval this payment added (from the later of
      // the previous expiry and the payment time to its new expiry), never
      // below now. Restoring the stored previous expiry instead would hand
      // days back when an earlier stacked payment was refunded first.
      [acc] = await tx<{ expires_at: Date }[]>`
        UPDATE club_access
        SET expires_at = GREATEST(
          now(),
          expires_at - (
            ${pay.access_after_expires_at}::timestamptz
            - GREATEST(COALESCE(${pay.access_before_expires_at}::timestamptz, ${pay.created_at}::timestamptz), ${pay.created_at}::timestamptz)
          )
        ),
        updated_at = now()
        WHERE tg_user_id = ${userId} AND scope = ${pay.scope}
          AND expires_at > now()
        RETURNING expires_at`;
    } else {
      // Payments recorded before the boundary columns were introduced do not
      // have an exact previous expiry; retain the old best-effort behaviour.
      [acc] = await tx<{ expires_at: Date }[]>`
        UPDATE club_access
        SET expires_at = expires_at - make_interval(days => ${pay.days}), updated_at = now()
        WHERE tg_user_id = ${userId} AND scope = ${pay.scope}
        RETURNING expires_at`;
    }
    // When nothing is left, the access is over: no "renew" reminders after a refund.
    if (acc && new Date(acc.expires_at).getTime() <= Date.now()) {
      await tx`
        UPDATE club_access SET reminder_stage = 2
        WHERE tg_user_id = ${userId} AND scope = ${pay.scope}`;
    }
    await logAccess(tx, {
      userId,
      scope: pay.scope,
      action: "refund",
      source: chargeId.slice(0, 200),
      days: pay.days,
      expiresAt: acc ? new Date(acc.expires_at) : null,
      actor,
    });
    return true;
  });
}

/** The last 30 days, from first interest to money: distinct guests at each step. */
export type ClubFunnel = {
  checkouts: number;
  manualOrders: number;
  paidStars: number;
  paidCrypto: number;
  paidManual: number;
  buyers: number;
  abandonedNudged: number;
};

export async function getClubFunnel(): Promise<ClubFunnel> {
  await ensureClubSchema();
  const [f] = await sql()<ClubFunnel[]>`
    SELECT
      (SELECT COUNT(DISTINCT tg_user_id) FROM club_checkout_intents
        WHERE created_at > now() - interval '30 days')::int AS "checkouts",
      (SELECT COUNT(DISTINCT tg_user_id) FROM club_manual_orders
        WHERE created_at > now() - interval '30 days')::int AS "manualOrders",
      (SELECT COUNT(DISTINCT tg_user_id) FROM club_payments
        WHERE provider = 'stars' AND status = 'paid'
          AND created_at > now() - interval '30 days')::int AS "paidStars",
      (SELECT COUNT(DISTINCT tg_user_id) FROM club_payments
        WHERE provider <> 'stars' AND status = 'paid'
          AND created_at > now() - interval '30 days')::int AS "paidCrypto",
      (SELECT COUNT(DISTINCT tg_user_id) FROM club_manual_orders
        WHERE status = 'paid' AND updated_at > now() - interval '30 days')::int AS "paidManual",
      (SELECT COUNT(DISTINCT u) FROM (
        SELECT tg_user_id AS u FROM club_payments
          WHERE status = 'paid' AND created_at > now() - interval '30 days'
        UNION SELECT tg_user_id FROM club_manual_orders
          WHERE status = 'paid' AND updated_at > now() - interval '30 days') x)::int AS "buyers",
      (SELECT COUNT(*) FROM club_checkout_intents
        WHERE nudged_at > now() - interval '30 days')::int AS "abandonedNudged"`;
  return f;
}

/** The last 24 hours of closed-catalogue money, for the owner's morning summary. */
export type ClubDigest = {
  starsPayments: number;
  stars: number;
  cryptoPayments: number;
  cryptoAmounts: string[];
  manualPaid: number;
  manualAmounts: string[];
  waitingReceipts: number;
  endingSoon: number;
};

export async function getClubDigest(): Promise<ClubDigest> {
  await ensureClubSchema();
  const s = sql();
  const [st] = await s<{ n: number; stars: number }[]>`
    SELECT COUNT(*)::int AS n, COALESCE(SUM(stars), 0)::int AS stars FROM club_payments
    WHERE provider = 'stars' AND status = 'paid' AND created_at > now() - interval '24 hours'`;
  const crypto = await s<{ amount: string | null }[]>`
    SELECT amount FROM club_payments
    WHERE provider <> 'stars' AND status = 'paid' AND created_at > now() - interval '24 hours'`;
  const manual = await s<{ amount: string }[]>`
    SELECT amount FROM club_manual_orders
    WHERE status = 'paid' AND updated_at > now() - interval '24 hours'`;
  const [w] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM club_manual_orders
    WHERE status = 'pending' AND receipt_at IS NOT NULL AND expires_at > now()`;
  const [e] = await s<{ n: number }[]>`
    SELECT COUNT(DISTINCT tg_user_id)::int AS n FROM club_access
    WHERE expires_at > now() AND expires_at <= now() + interval '3 days'`;
  return {
    starsPayments: st?.n ?? 0,
    stars: st?.stars ?? 0,
    cryptoPayments: crypto.length,
    cryptoAmounts: crypto.map((r) => r.amount ?? "крипта"),
    manualPaid: manual.length,
    manualAmounts: manual.map((r) => r.amount),
    waitingReceipts: w?.n ?? 0,
    endingSoon: e?.n ?? 0,
  };
}

/** The summary text; null when the day had no money and nothing waits. */
export function clubDigestText(d: ClubDigest): string | null {
  const paid = d.starsPayments + d.cryptoPayments + d.manualPaid;
  if (paid === 0 && d.waitingReceipts === 0 && d.endingSoon === 0) return null;
  const lines = ["☀️ <b>Закрытый каталог за сутки</b>"];
  lines.push(paid ? `Оплат: ${paid}` : "Оплат не было.");
  if (d.starsPayments) lines.push(`• звёздами: ${d.starsPayments}, ${d.stars} ⭐`);
  if (d.cryptoPayments) lines.push(`• криптой онлайн: ${d.cryptoAmounts.join(", ")}`);
  if (d.manualPaid) lines.push(`• через менеджера: ${d.manualAmounts.join(", ")}`);
  if (d.waitingReceipts) {
    lines.push(`⏳ Ждут проверки квитанции: ${d.waitingReceipts}. Клиенты уже оплатили.`);
  }
  if (d.endingSoon) lines.push(`Доступ заканчивается в ближайшие 3 дня у ${d.endingSoon} чел.`);
  return lines.join("\n");
}

export type ClubStats = {
  activeMembers: number;
  paidStars: number;
  payments: number;
  manualPayments: number;
  manualPending: number;
  manualRecent: Array<{
    id: string;
    userId: number;
    username: string | null;
    plan: ClubPlan;
    scope: AccessScope;
    method: ManualPaymentMethod;
    amount: string;
    status: ManualOrderStatus;
    createdAt: Date;
  }>;
  recent: ClubPaymentRow[];
};

export async function getClubStats(): Promise<ClubStats> {
  await ensureClubSchema();
  const s = sql();
  const [m] = await s<{ n: number }[]>`
    SELECT COUNT(DISTINCT tg_user_id)::int AS n FROM club_access WHERE expires_at > now()`;
  const [p] = await s<{ n: number; stars: number }[]>`
    SELECT COUNT(*)::int AS n, COALESCE(SUM(stars), 0)::int AS stars
    FROM club_payments WHERE status = 'paid'`;
  const [manual] = await s<{ paid: number; pending: number }[]>`
    SELECT COUNT(*) FILTER (WHERE status = 'paid')::int AS paid,
      COUNT(*) FILTER (WHERE status = 'pending' AND expires_at > now())::int AS pending
    FROM club_manual_orders`;
  const manualRows = await s<ManualOrderRow[]>`
    SELECT id, tg_user_id, tg_username, plan, scope, method, amount, status, created_at, details, expires_at
    FROM club_manual_orders ORDER BY created_at DESC LIMIT 10`;
  const recent = await s<ClubPaymentRow[]>`
    SELECT * FROM club_payments ORDER BY created_at DESC LIMIT 10`;
  return {
    activeMembers: m?.n ?? 0,
    paidStars: p?.stars ?? 0,
    payments: p?.n ?? 0,
    manualPayments: manual?.paid ?? 0,
    manualPending: manual?.pending ?? 0,
    manualRecent: manualRows
      .map((row) => {
        const order = mapManualOrder(row);
        return order
          ? {
              id: order.id,
              userId: order.userId,
              username: order.username,
              plan: order.plan,
              scope: order.scope,
              method: order.method,
              amount: order.amount,
              status: order.status,
              createdAt: new Date(row.created_at),
            }
          : null;
      })
      .filter((row): row is NonNullable<typeof row> => !!row),
    recent,
  };
}

// ---- invoices ----

/** A t.me/$… invoice link the Mini App opens with WebApp.openInvoice. */
export function clubInvoicePayload(
  plan: ClubPlan,
  scope: AccessScope,
  userId: number,
  stars: number,
  lang: "ru" | "en" | "ar" = "ru",
) {
  const title = invoiceTitle(plan, scope, lang);
  return {
    title,
    description: clubDescription(lang),
    payload: encodePayload(plan, scope, userId, stars),
    currency: "XTR",
    prices: [{ label: title, amount: stars }],
  };
}

export async function createClubInvoiceLink(
  plan: ClubPlan,
  scope: AccessScope,
  userId: number,
  stars: number,
  lang: "ru" | "en" | "ar" = "ru",
): Promise<string> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) throw new Error("BOT_TOKEN is not set");
  // For Telegram Stars Bot API 7.4+ requires provider_token to be omitted,
  // rather than sent as an empty string. grammY's convenience overload always
  // serializes the positional provider_token, so use the raw method here.
  // This is the invoice path used by WebApp.openInvoice in the Mini App.
  return await new Api(token).raw.createInvoiceLink(
    clubInvoicePayload(plan, scope, userId, stars, lang),
  );
}

/**
 * One part of a price above the Stars limit. The title stays within Telegram's
 * 32 characters; the description names what the whole set buys.
 */
export function clubPartInvoicePayload(
  plan: ClubPlan,
  scope: AccessScope,
  userId: number,
  total: number,
  part: number,
  lang: "ru" | "en" | "ar" = "ru",
) {
  const amounts = splitStars(total);
  const stars = amounts[part - 1];
  if (!stars) throw new Error(`no part ${part} of ${total} stars`);
  const n = amounts.length;
  const sum = fmtThousands(total);
  const where =
    scope === ALL_CITIES
      ? { ru: "все города", en: "all cities", ar: "كل المدن" }[lang]
      : lang === "ru"
        ? scopeLabel(scope)
        : (getCity(scope)?.[lang] ?? scope);
  const term = ORDER_TEXT[lang].plans[plan.id];
  const title = {
    ru: `Каталог · платёж ${part} из ${n}`,
    en: `Catalogue · payment ${part} of ${n}`,
    ar: `الكتالوج · دفعة ${part} من ${n}`,
  }[lang];
  const description = {
    ru:
      `Закрытый каталог TRUMP CURVES: ${where}, ${term}. Платёж ${part} из ${n}, ` +
      `всего ${sum} ⭐: доступ откроется после последнего. Оплачивается только просмотр анкет, 18+.`,
    en:
      `TRUMP CURVES private catalogue: ${where}, ${term}. Payment ${part} of ${n}, ` +
      `${sum} ⭐ in total: access opens after the last one. You pay only for viewing profiles, 18+.`,
    ar:
      `الكتالوج الخاص لدى TRUMP CURVES: ${where}، ${term}. الدفعة ${part} من ${n}، ` +
      `المجموع ${sum} ⭐: يُفتح الوصول بعد الدفعة الأخيرة. تدفع مقابل مشاهدة الملفات فقط، ‎18+‎.`,
  }[lang];
  return {
    title,
    description,
    payload: encodePartPayload(plan, scope, userId, total, part, amounts.length),
    currency: "XTR",
    prices: [{ label: title, amount: stars }],
  };
}

export async function createClubPartInvoiceLink(
  plan: ClubPlan,
  scope: AccessScope,
  userId: number,
  total: number,
  part: number,
  lang: "ru" | "en" | "ar" = "ru",
): Promise<string> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) throw new Error("BOT_TOKEN is not set");
  return await new Api(token).raw.createInvoiceLink(
    clubPartInvoicePayload(plan, scope, userId, total, part, lang),
  );
}

export function describeGrants(grants: AccessGrant[]): string {
  return grants.map((g) => `${scopeLabel(g.scope)} ${untilText(g.expiresAt)}`).join(", ");
}

/** Line for an admin's inquiry card when the sender has catalogue access. */
export async function memberBadge(userId?: number): Promise<string | null> {
  if (!userId || !dbAvailable()) return null;
  try {
    const grants = await getAccess(userId);
    return grants.length ? `🔒 Доступ к закрытому каталогу: ${describeGrants(grants)}` : null;
  } catch (e) {
    console.error("[club] access lookup failed:", e);
    return null;
  }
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
  // Expiry is exclusive: accepting the exact boundary creates a small but
  // avoidable replay window for copied private-photo URLs.
  if (exp * 1000 <= now) return false;
  const a = Buffer.from(sign(name, exp, key));
  const b = Buffer.from(m[2]);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---- access requests handled by a manager ----

export function accessRequestText(
  user: { id: number; username?: string; first_name?: string },
  source: string,
  scope: AccessScope = ALL_CITIES,
): string {
  const esc = escapeHtml;
  const who = user.username ? "@" + esc(user.username) : esc(user.first_name || "гость");
  return [
    "🔑 <b>Запрос доступа в закрытый каталог</b>",
    `От: ${who} (<code>${user.id}</code>)`,
    `Что просит: ${esc(scope === ALL_CITIES ? "все города" : scopeLabel(scope))}`,
    `Источник: ${esc(source)}`,
    "",
    "Выдайте доступ кнопкой ниже или откажите. Клиент получит сообщение от бота.",
  ].join("\n");
}

/** Approve buttons for the requested scope, plus "all cities" when one city was asked. */
export function accessRequestKeyboard(userId: number, scope: AccessScope = ALL_CITIES) {
  const b = (text: string, data: string) => [{ text, callback_data: data }];
  // One button per row: two per row get cut off on phones.
  const rows = [];
  if (scope !== ALL_CITIES) {
    const city = scopeLabel(scope);
    rows.push(b(`✅ ${city} · навсегда`, `club:grant:${userId}:${FOREVER_DAYS}:${scope}`));
    rows.push(b(`✅ ${city} · 30 дней`, `club:grant:${userId}:30:${scope}`));
  }
  rows.push(b("✅ Все города · навсегда", `club:grant:${userId}:${FOREVER_DAYS}:all`));
  rows.push(b("✅ Все города · 30 дней", `club:grant:${userId}:30:all`));
  rows.push(b("💳 Запросить оплату (реквизиты)", `club:bill:${userId}:${scope}`));
  rows.push(b("✖ Отказать", `club:deny:${userId}`));
  return { inline_keyboard: rows };
}

/**
 * "до 31.12.2026", or "навсегда" for access without an end, in the guest's
 * language. Every "access until …" line goes through this.
 */
export function untilText(d: Date | string, lang: "ru" | "en" | "ar" = "ru"): string {
  if (isForever(d)) return { ru: "навсегда", en: "forever", ar: "للأبد" }[lang];
  return `${{ ru: "до", en: "until", ar: "حتى" }[lang]} ${formatDate(d)}`;
}

/** What a refund took back, for the manager: "−30 дн." or the whole access forever. */
export function refundedDaysText(days: number): string {
  return days >= FOREVER_DAYS
    ? "бессрочный доступ отозван"
    : `срок доступа уменьшен на ${days} дн.`;
}

export function formatDate(d: Date | string): string {
  return new Date(d).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Moscow",
  });
}
