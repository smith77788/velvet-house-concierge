// Guest statuses: pure data shared by the server, the bot and the admin UI.

export type LoyaltyLevel = "guest" | "silver" | "gold" | "black";

/** Minimum score (fulfilled requests + recommended guests) for each level. */
export const LEVELS: { id: LoyaltyLevel; min: number; name: string }[] = [
  { id: "guest", min: 0, name: "Guest" },
  { id: "silver", min: 1, name: "Silver" },
  { id: "gold", min: 3, name: "Gold" },
  { id: "black", min: 6, name: "Black" },
];

export const DEFAULT_PERKS: Record<LoyaltyLevel, { ru: string; en: string; ar: string }> = {
  guest: {
    ru: "Персональный консьерж и полная конфиденциальность.",
    en: "A personal concierge and full discretion.",
    ar: "كونسيرج شخصي وسرية تامة.",
  },
  silver: {
    ru: "Приоритетный ответ менеджера.",
    en: "Priority replies from your manager.",
    ar: "رد أسرع من مديرك.",
  },
  gold: {
    ru: "Приоритетный ответ и первыми — новые анкеты вашего города.",
    en: "Priority replies and first look at new profiles in your city.",
    ar: "رد أسرع وأولوية الاطلاع على الملفات الجديدة في مدينتك.",
  },
  black: {
    ru: "Личный менеджер, первыми — новые анкеты и особые условия по договорённости.",
    en: "A dedicated manager, first look at new profiles and special terms by arrangement.",
    ar: "مدير مخصص، وأولوية الاطلاع على الملفات الجديدة، وشروط خاصة بالاتفاق.",
  },
};

export function levelFor(score: number) {
  let cur = LEVELS[0];
  for (const l of LEVELS) if (score >= l.min) cur = l;
  const next = LEVELS.find((l) => l.min > score) ?? null;
  return { cur, next };
}

export const perksKey = (level: LoyaltyLevel) => `loyalty_perks_${level}`;

export const PERKS_KEYS = LEVELS.map((l) => perksKey(l.id));

/**
 * Perks of a level. The owner edits them in Russian, so a custom text replaces
 * the Russian default only; other languages keep the translated defaults.
 */
export function perksFor(
  level: LoyaltyLevel,
  locale: string,
  settings: Record<string, string> = {},
): string {
  if (locale === "ru") return settings[perksKey(level)]?.trim() || DEFAULT_PERKS[level].ru;
  return locale === "ar" ? DEFAULT_PERKS[level].ar : DEFAULT_PERKS[level].en;
}
