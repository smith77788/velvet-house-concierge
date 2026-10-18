// Closed-catalogue prices in three currencies kept in step: typing one fills
// the other two by the rates, so Stars, USDT and roubles always match.

/** What Telegram pays the bot owner for one Star, in dollars (withdrawal rate). */
export const DEFAULT_STAR_USD = 0.013;

export type PriceRates = {
  /** Dollars per Star. */
  starUsd: number;
  /** Roubles per dollar; null when unknown (the rouble field is then left alone). */
  usdRub: number | null;
};

export type PriceTriple = { stars: string; usd: string; rub: string };

/** "12 000 ₽", "19,5", "120 $" → the number; null when empty or not positive. */
export function parsePrice(raw: string | null | undefined): number | null {
  const m = /^\s*([\d\s\u00a0]+(?:[.,]\d+)?)/.exec(raw ?? "");
  if (!m) return null;
  const n = Number(m[1].replace(/[\s\u00a0]/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 && n < 1e9 ? n : null;
}

/** Whole Stars, at least 1. */
export const fmtStars = (n: number): string => String(Math.max(1, Math.round(n)));

/** Dollars with up to two decimals: "19.5", "120". */
export const fmtUsdPrice = (n: number): string => String(Math.round(n * 100) / 100);

/** Roubles rounded to tens, with a thin space: "1 750 ₽". */
export const fmtRubPrice = (n: number): string =>
  `${(Math.round(n / 10) * 10).toLocaleString("ru-RU").replace(/[\u00a0\u202f]/g, " ")} ₽`;

/** Recompute the other two prices after `field` was edited. */
export function syncPrices(
  field: keyof PriceTriple,
  value: string,
  current: PriceTriple,
  rates: PriceRates,
): PriceTriple {
  const next = { ...current, [field]: value };
  const n = parsePrice(value);
  if (n === null || !(rates.starUsd > 0)) return next;
  const usd = field === "stars" ? n * rates.starUsd : field === "usd" ? n : null;
  const fromRub = field === "rub" && rates.usdRub ? n / rates.usdRub : null;
  const dollars = usd ?? fromRub;
  if (dollars === null) return next;
  if (field !== "stars") next.stars = fmtStars(dollars / rates.starUsd);
  if (field !== "usd") next.usd = fmtUsdPrice(dollars);
  if (field !== "rub" && rates.usdRub) next.rub = fmtRubPrice(dollars * rates.usdRub);
  return next;
}

type Tier = "all" | "city";
type Plan = "month" | "year";

/** Settings keys of one plan's price in each currency. */
export const clubPriceKeys = (tier: Tier, plan: Plan) => ({
  stars: tier === "all" ? `club_price_${plan}` : `club_price_city_${plan}`,
  usd: `club_price_usd_${tier}_${plan}`,
  rub: `club_price_rub_${tier}_${plan}`,
});

export const CLUB_PRICE_PLANS: { tier: Tier; plan: Plan; label: string; defaultStars: number }[] = [
  { tier: "all", plan: "month", label: "Все города · 30 дней", defaultStars: 1500 },
  { tier: "all", plan: "year", label: "Все города · 12 месяцев", defaultStars: 12000 },
  { tier: "city", plan: "month", label: "Один город · 30 дней", defaultStars: 900 },
  { tier: "city", plan: "year", label: "Один город · 12 месяцев", defaultStars: 7000 },
];

/** Settings keys the admin's price editor owns. */
export const CLUB_PRICE_EDITOR_KEYS = [
  ...CLUB_PRICE_PLANS.flatMap((r) => Object.values(clubPriceKeys(r.tier, r.plan))),
  "club_star_usd",
  "club_usd_rub",
];

// ---- prices above one Stars invoice ----

/**
 * A Stars price as invoice amounts of at most `max` each: one when it fits,
 * otherwise as few nearly equal parts as possible (the first ones a star larger).
 */
export function splitStarsBy(total: number, max: number): number[] {
  if (!Number.isInteger(total) || total <= 0 || !(max > 0)) return [];
  const n = Math.ceil(total / max);
  const base = Math.floor(total / n);
  const extra = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

/** "2 платежа", "5 платежей", "21 платёж". */
export function fmtParts(n: number): string {
  const d = n % 10;
  const h = n % 100;
  const word =
    d === 1 && h !== 11
      ? "платёж"
      : d >= 2 && d <= 4 && (h < 12 || h > 14)
        ? "платежа"
        : "платежей";
  return `${n} ${word}`;
}

/** "100 000": thousands apart with a no-break space. */
export const fmtThousands = (n: number): string =>
  Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
