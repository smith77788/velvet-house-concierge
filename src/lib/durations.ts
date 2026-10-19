// How long a meeting is, as offered in the request form. Requests store the
// Russian label (managers read Russian); guests see it in their own language.

export const DURATIONS = ["2h", "3h", "evening", "dinner", "24h", "weekend", "travel"] as const;

export const DURATION_LABEL: Record<string, { ru: string; en: string; ar: string }> = {
  "2h": { ru: "2 часа", en: "2 hours", ar: "ساعتان" },
  "3h": { ru: "3 часа", en: "3 hours", ar: "3 ساعات" },
  evening: { ru: "Вечер", en: "Evening", ar: "أمسية" },
  dinner: { ru: "Ужин", en: "Dinner", ar: "عشاء" },
  "24h": { ru: "24 часа", en: "24 hours", ar: "24 ساعة" },
  weekend: { ru: "Уикенд", en: "Weekend", ar: "عطلة نهاية الأسبوع" },
  travel: { ru: "Поездка", en: "Travel", ar: "سفر" },
};

/** A stored duration in the reader's language; anything else as written. */
export function durationLabel(stored: string, locale: "ru" | "en" | "ar"): string {
  const hit = Object.values(DURATION_LABEL).find((l) => l.ru === stored.trim());
  return hit ? hit[locale] : stored;
}
