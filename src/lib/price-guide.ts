// Price guide on a profile: "from 30 000 ₽ for 2 hours". Set by the agency
// per profile (never imported from questionnaires); the exact terms are still
// given by the concierge. Only the companion's time is priced — never services.

export const PRICE_CURRENCIES = ["RUB", "USD", "EUR", "AED", "THB"] as const;
export type PriceCurrency = (typeof PRICE_CURRENCIES)[number];

export const PRICE_UNITS = ["hour", "2h", "evening", "day"] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export type PriceGuide = { from: number; currency: PriceCurrency; unit: PriceUnit };

export const PRICE_MAX = 100_000_000;

const SYMBOL: Record<PriceCurrency, string> = {
  RUB: "₽",
  USD: "$",
  EUR: "€",
  AED: "AED",
  THB: "฿",
};

const UNIT_LABEL: Record<PriceUnit, Record<"ru" | "en" | "ar", string>> = {
  hour: { ru: "за час", en: "per hour", ar: "للساعة" },
  "2h": { ru: "за 2 часа", en: "for 2 hours", ar: "لساعتين" },
  evening: { ru: "за вечер", en: "per evening", ar: "للأمسية" },
  day: { ru: "за сутки", en: "per 24 hours", ar: "لـ24 ساعة" },
};

/** Admin labels (Russian). */
export const PRICE_UNIT_ADMIN: Record<PriceUnit, string> = {
  hour: "за час",
  "2h": "за 2 часа",
  evening: "за вечер",
  day: "за сутки",
};

/** A complete, valid guide from loose stored values, or null. */
export function priceGuideOf(
  from: number | string | null | undefined,
  currency: string | null | undefined,
  unit: string | null | undefined,
): PriceGuide | null {
  const n = typeof from === "string" ? Number(from) : from;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0 || n > PRICE_MAX) return null;
  const c = (PRICE_CURRENCIES as readonly string[]).includes(currency ?? "")
    ? (currency as PriceCurrency)
    : "RUB";
  const u = (PRICE_UNITS as readonly string[]).includes(unit ?? "") ? (unit as PriceUnit) : "2h";
  return { from: n, currency: c, unit: u };
}

const lang = (locale: string): "ru" | "en" | "ar" =>
  locale === "ru" || locale === "ar" ? locale : "en";

/** "30 000 ₽" / "$500" / "2 000 AED". */
export function formatAmount(g: Pick<PriceGuide, "from" | "currency">, locale = "ru"): string {
  const num = new Intl.NumberFormat(
    lang(locale) === "ar" ? "en" : lang(locale) === "ru" ? "ru-RU" : "en-US",
    {
      maximumFractionDigits: 0,
    },
  )
    .format(g.from)
    .replace(/\u00a0|\u202f/g, " ");
  const sym = SYMBOL[g.currency];
  return g.currency === "USD" || g.currency === "EUR" ? `${sym}${num}` : `${num} ${sym}`;
}

/** "от 30 000 ₽ за 2 часа". */
export function priceGuideLabel(g: PriceGuide, locale = "ru"): string {
  const l = lang(locale);
  const from = l === "ru" ? "от" : l === "ar" ? "من" : "from";
  return `${from} ${formatAmount(g, locale)} ${UNIT_LABEL[g.unit][l]}`;
}

/** Short form for cards: "от 30 000 ₽". */
export function priceGuideShort(g: PriceGuide, locale = "ru"): string {
  const l = lang(locale);
  const from = l === "ru" ? "от" : l === "ar" ? "من" : "from";
  return `${from} ${formatAmount(g, locale)}`;
}

/**
 * Cheapest guide first. Amounts are compared within one currency only; rows
 * in other currencies follow in their own groups, and rows "on request" come
 * last. Stable, so the catalogue order wins ties.
 */
export function sortByPriceGuide<T extends { priceGuide?: PriceGuide | null }>(list: T[]): T[] {
  const order = (g?: PriceGuide | null) => (g ? PRICE_CURRENCIES.indexOf(g.currency) : 99);
  return list
    .map((item, i) => ({ item, i }))
    .sort(
      (a, b) =>
        order(a.item.priceGuide) - order(b.item.priceGuide) ||
        (a.item.priceGuide?.from ?? 0) - (b.item.priceGuide?.from ?? 0) ||
        a.i - b.i,
    )
    .map((x) => x.item);
}
