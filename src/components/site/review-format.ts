// Shared formatting for anonymous guest reviews (profile page and trust strip).

const COUNT_WORDS: Record<string, Partial<Record<Intl.LDMLPluralRule, string>>> = {
  ru: { one: "отзыв", few: "отзыва", many: "отзывов", other: "отзыва" },
  en: { one: "review", other: "reviews" },
  ar: { zero: "آراء", one: "رأي", two: "رأيان", few: "آراء", many: "رأيًا", other: "رأي" },
};

/** «1 отзыв», «3 отзыва», «12 отзывов». */
export function reviewCount(n: number, locale: string): string {
  const lang = locale === "ru" || locale === "ar" ? locale : "en";
  const rule = new Intl.PluralRules(lang).select(n);
  const words = COUNT_WORDS[lang];
  return `${n} ${words[rule] ?? words.other}`;
}

/** Month and year only: an exact day could tie a review to a meeting. */
export function reviewMonth(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(
    locale === "ru" ? "ru-RU" : locale === "ar" ? "ar" : "en-GB",
    { month: "long", year: "numeric" },
  );
}

/** One decimal, locale comma: «4,8». */
export function reviewAverage(avg: number, locale: string): string {
  return avg.toLocaleString(locale === "ru" ? "ru-RU" : locale === "ar" ? "ar" : "en-GB", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}
