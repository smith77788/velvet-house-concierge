import { CITIES, LANGUAGES, type City } from "@/lib/cities";

/** Languages understood by the concierge. Values match the profile database. */
export type SmartSearchLocale = "ru" | "en" | "ar";

export type SmartSearchRequestType =
  "profile_search" | "availability_check" | "pricing" | "booking" | "general";

export type SmartSearchAge = { min: number; max: number };

export type SmartSearchPeriodKind =
  "date" | "range" | "today" | "tomorrow" | "this_week" | "weekend" | "weekday";

export type SmartSearchPeriod = {
  kind: SmartSearchPeriodKind;
  from: string;
  to: string;
};

export type SmartSearchFilters = {
  /** One or more canonical city slugs, suitable for profileMatchesCity(). */
  citySlugs: string[];
  /** Inclusive age bounds. Null means that age was not stated confidently. */
  age: SmartSearchAge | null;
  /** Canonical values from the existing LANGUAGES/profile schema. */
  languages: string[];
  /** Inclusive ISO date bounds, or null when no date was stated. */
  period: SmartSearchPeriod | null;
  requestType: SmartSearchRequestType;
};

export type SmartSearchResult = {
  query: string;
  locale: SmartSearchLocale;
  filters: SmartSearchFilters;
  /** True when a human should ask a follow-up before showing a selection. */
  needsClarification: boolean;
  /** Never implies inventory exists; it only describes parser certainty. */
  confidence: "high" | "medium" | "low";
  /** Words/phrases not mapped to a safe known filter. Never used as results. */
  unresolved: string[];
  /** Localised, inventory-safe next response for the bot or Mini App. */
  reply: string;
};

export type SmartSearchOptions = {
  locale?: SmartSearchLocale;
  /** Fixed clock makes relative periods deterministic in tests and replay logs. */
  referenceDate?: Date;
};

const MAX_QUERY_LENGTH = 500;
const MIN_AGE = 18;
const MAX_AGE = 99;

function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/ـ/g, "")
    .replace(/ё/g, "е")
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasPhrase(text: string, phrase: string): boolean {
  const normalized = normalizeText(phrase);
  if (!normalized) return false;
  return new RegExp(`(?:^| )${escapeRegExp(normalized)}(?:$| )`, "u").test(text);
}

function validAge(age: number): boolean {
  return Number.isInteger(age) && age >= MIN_AGE && age <= MAX_AGE;
}

function ageRange(a: number, b = a): SmartSearchAge | null {
  if (!validAge(a) || !validAge(b)) return null;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

/**
 * Reads only explicit age markers. A bare number is deliberately ignored:
 * dates, prices and durations are too easy to misclassify as an age.
 */
function extractAge(query: string): SmartSearchAge | null {
  // Keep range dashes, but turn slash/punctuation in "y/o" into spaces.
  const normalized = query
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/ـ/g, "")
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}–—-]+/gu, " ")
    .trim();
  const number = "(\\d{2})";
  const rangePatterns = [
    new RegExp(
      `(?:age(?:d)?|возраст(?:ом)?|العمر)?\\s*${number}\\s*(?:-|–|—|до|to|between|между)\\s*${number}`,
      "iu",
    ),
    new RegExp(`(?:from|от|من)\\s*${number}\\s*(?:to|до|до|إلى|الى)\\s*${number}`, "iu"),
  ];
  for (const pattern of rangePatterns) {
    const match = normalized.match(pattern);
    if (match) {
      const result = ageRange(Number(match[1]), Number(match[2]));
      if (result) return result;
    }
  }

  const singlePatterns = [
    new RegExp(
      `(?:age(?:d)?|возраст(?:ом)?|العمر)\\s*(?:is|есть|هو|هي)?\\s*[:#-]?\\s*${number}`,
      "iu",
    ),
    new RegExp(
      `${number}\\s*(?:лет|года|год|years?\\s*old|years?|yrs?|y\\s*o|yo|y|سنة|سنوات|عام)`,
      "iu",
    ),
  ];
  for (const pattern of singlePatterns) {
    const match = normalized.match(pattern);
    if (match) {
      const result = ageRange(Number(match[1]));
      if (result) return result;
    }
  }
  return null;
}

function cityAliases(city: City): string[] {
  return [city.slug.replace(/-/g, " "), city.ru, city.en, city.ar, city.ruIn]
    .map(normalizeText)
    .filter((alias, index, all) => alias.length >= 3 && all.indexOf(alias) === index)
    .sort((a, b) => b.length - a.length);
}

function extractCities(query: string): string[] {
  const text = normalizeText(query);
  const found: string[] = [];
  // Longer aliases first keep a future "city centre" alias from shadowing a
  // more precise city name. We still allow multiple cities in one request.
  for (const city of [...CITIES].sort((a, b) => a.slug.localeCompare(b.slug))) {
    if (cityAliases(city).some((alias) => hasPhrase(text, alias))) found.push(city.slug);
  }
  return found;
}

type LanguageAlias = { canonical: (typeof LANGUAGES)[number]; aliases: string[] };

const LANGUAGE_ALIASES: LanguageAlias[] = [
  {
    canonical: "Русский",
    aliases: ["русский", "русская", "русски", "russian", "russki", "ru", "الروسية"],
  },
  {
    canonical: "Английский",
    aliases: ["английский", "английская", "англ", "english", "en", "الإنجليزية"],
  },
  {
    canonical: "Арабский",
    aliases: ["арабский", "арабская", "араб", "arabic", "العربية", "عربي", "ar"],
  },
  {
    canonical: "Французский",
    aliases: ["французский", "французская", "french", "français", "fr", "الفرنسية"],
  },
  {
    canonical: "Итальянский",
    aliases: ["итальянский", "итальянская", "italian", "italiano", "it", "الإيطالية"],
  },
  {
    canonical: "Испанский",
    aliases: ["испанский", "испанская", "spanish", "español", "es", "الإسبانية"],
  },
  {
    canonical: "Немецкий",
    aliases: ["немецкий", "немецкая", "german", "deutsch", "de", "الألمانية"],
  },
];

function extractLanguages(query: string): string[] {
  const text = normalizeText(query);
  return LANGUAGE_ALIASES.filter((language) =>
    language.aliases.some((alias) => hasPhrase(text, alias)),
  )
    .map((language) => language.canonical)
    .filter((language, index, all) => all.indexOf(language) === index);
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function mondayOfWeek(date: Date): Date {
  const result = new Date(date);
  const day = result.getUTCDay();
  result.setUTCDate(result.getUTCDate() - (day === 0 ? 6 : day - 1));
  return result;
}

const WEEKDAYS: Array<{ names: string[]; day: number }> = [
  { names: ["понедельник", "monday", "الاثنين", "الإثنين"], day: 1 },
  { names: ["вторник", "tuesday", "الثلاثاء"], day: 2 },
  { names: ["среда", "среду", "wednesday", "الأربعاء"], day: 3 },
  { names: ["четверг", "четверг", "thursday", "الخميس"], day: 4 },
  { names: ["пятница", "пятницу", "friday", "الجمعة"], day: 5 },
  { names: ["суббота", "субботу", "saturday", "السبت"], day: 6 },
  { names: ["воскресенье", "воскресенье", "sunday", "الأحد"], day: 0 },
];

const MONTHS: Array<{ names: string[]; month: number }> = [
  { names: ["января", "январь", "january", "يناير"], month: 1 },
  { names: ["февраля", "февраль", "february", "فبراير"], month: 2 },
  { names: ["марта", "март", "march", "مارس"], month: 3 },
  { names: ["апреля", "апрель", "april", "أبريل"], month: 4 },
  { names: ["мая", "май", "may", "مايو"], month: 5 },
  { names: ["июня", "июнь", "june", "يونيو"], month: 6 },
  { names: ["июля", "июль", "july", "يوليو"], month: 7 },
  { names: ["августа", "август", "august", "أغسطس"], month: 8 },
  { names: ["сентября", "сентябрь", "september", "سبتمبر"], month: 9 },
  { names: ["октября", "октябрь", "october", "أكتوبر"], month: 10 },
  { names: ["ноября", "ноябрь", "november", "نوفمبر"], month: 11 },
  { names: ["декабря", "декабрь", "december", "ديسمبر"], month: 12 },
];

function period(kind: SmartSearchPeriodKind, from: Date, to = from): SmartSearchPeriod {
  return { kind, from: dayKey(from), to: dayKey(to) };
}

function extractPeriod(query: string, referenceDate: Date): SmartSearchPeriod | null {
  const text = normalizeText(query);
  const dateInput = query
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/ـ/g, "")
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}./-]+/gu, " ")
    .trim();
  const today = new Date(referenceDate);
  today.setUTCHours(12, 0, 0, 0);
  if (["сегодня", "today", "اليوم"].some((x) => hasPhrase(text, x))) return period("today", today);
  if (["завтра", "tomorrow", "غدا", "غدًا"].some((x) => hasPhrase(text, x)))
    return period("tomorrow", addDays(today, 1));
  if (
    ["на этой неделе", "this week", "هذا الأسبوع", "هذا الاسبوع"].some((x) => hasPhrase(text, x))
  ) {
    const from = mondayOfWeek(today);
    return period("this_week", from, addDays(from, 6));
  }
  if (
    ["выходные", "на выходных", "weekend", "عطلة نهاية الأسبوع", "نهاية الأسبوع"].some((x) =>
      hasPhrase(text, x),
    )
  ) {
    const monday = mondayOfWeek(today);
    return period("weekend", addDays(monday, 5), addDays(monday, 6));
  }

  for (const weekday of WEEKDAYS) {
    if (!weekday.names.some((name) => hasPhrase(text, name))) continue;
    const offset = (weekday.day - today.getUTCDay() + 7) % 7;
    return period("weekday", addDays(today, offset));
  }

  const iso = dateInput.match(/\b(20\d{2})[ -](\d{1,2})[ -](\d{1,2})\b/);
  if (iso) {
    const candidate = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12));
    if (candidate.getUTCMonth() === Number(iso[2]) - 1 && candidate.getUTCDate() === Number(iso[3]))
      return period("date", candidate);
  }

  const numeric = dateInput.match(/\b(\d{1,2})[./-](\d{1,2})(?:[./-](20\d{2}))?\b/);
  if (numeric) {
    const year = Number(numeric[3] ?? today.getUTCFullYear());
    const candidate = new Date(Date.UTC(year, Number(numeric[2]) - 1, Number(numeric[1]), 12));
    if (
      candidate.getUTCMonth() === Number(numeric[2]) - 1 &&
      candidate.getUTCDate() === Number(numeric[1])
    )
      return period("date", candidate);
  }

  for (const month of MONTHS) {
    const monthName = month.names.find((name) => hasPhrase(text, name));
    if (!monthName) continue;
    const match = text.match(
      new RegExp(
        `\\b(\\d{1,2})\\s+${escapeRegExp(normalizeText(monthName))}(?:\\s+(20\\d{2}))?\\b`,
        "u",
      ),
    );
    if (!match) continue;
    const year = Number(match[2] ?? today.getUTCFullYear());
    const candidate = new Date(Date.UTC(year, month.month - 1, Number(match[1]), 12));
    if (candidate.getUTCMonth() === month.month - 1 && candidate.getUTCDate() === Number(match[1]))
      return period("date", candidate);
  }
  return null;
}

function detectLocale(query: string, requested?: SmartSearchLocale): SmartSearchLocale {
  if (requested) return requested;
  const ru = (query.match(/[а-яё]/giu) ?? []).length;
  const ar = (query.match(/[\u0600-\u06ff]/gu) ?? []).length;
  return ar > ru && ar > 0 ? "ar" : ru > 0 ? "ru" : "en";
}

function requestType(query: string): SmartSearchRequestType {
  const text = normalizeText(query);
  if (
    ["забронировать", "бронь", "заказать", "book", "reserve", "reservation", "حجز", "احجز"].some(
      (x) => hasPhrase(text, x),
    )
  )
    return "booking";
  if (
    [
      "цена",
      "цены",
      "стоимость",
      "сколько",
      "price",
      "prices",
      "cost",
      "how much",
      "سعر",
      "السعر",
      "تكلفة",
      "كم",
    ].some((x) => hasPhrase(text, x))
  )
    return "pricing";
  if (
    [
      "свободна",
      "свободен",
      "доступна",
      "доступность",
      "available",
      "availability",
      "متاحة",
      "متاح",
    ].some((x) => hasPhrase(text, x))
  )
    return "availability_check";
  return query.trim() ? "profile_search" : "general";
}

function humanAge(age: SmartSearchAge, locale: SmartSearchLocale): string {
  if (age.min === age.max) return locale === "ru" ? `${age.min} лет` : `${age.min}`;
  return `${age.min}–${age.max}`;
}

function cityLabel(slug: string, locale: SmartSearchLocale): string {
  const city = CITIES.find((candidate) => candidate.slug === slug);
  return city ? (locale === "ru" ? city.ru : locale === "ar" ? city.ar : city.en) : slug;
}

function replyFor(
  locale: SmartSearchLocale,
  filters: SmartSearchFilters,
  needsClarification: boolean,
): string {
  const hasCriteria =
    filters.citySlugs.length > 0 ||
    filters.age !== null ||
    filters.languages.length > 0 ||
    filters.period !== null;
  if (!hasCriteria || needsClarification) {
    if (locale === "ar")
      return "أستطيع البحث بالمدينة والعمر واللغة والتاريخ. اكتب مثلاً: دبي، 25 سنة، الإنجليزية هذا الأسبوع.";
    if (locale === "en")
      return "I can search by city, age, language and date. For example: Dubai, 25 yo, English, this week.";
    return "Я могу искать по городу, возрасту, языку и дате. Например: Дубай, 25 лет, английский, на этой неделе.";
  }
  const details = [
    filters.citySlugs.length
      ? filters.citySlugs.map((slug) => cityLabel(slug, locale)).join(", ")
      : null,
    filters.age ? humanAge(filters.age, locale) : null,
    filters.languages.length ? filters.languages.join(", ") : null,
    filters.period
      ? `${filters.period.from}${filters.period.to !== filters.period.from ? `–${filters.period.to}` : ""}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (filters.requestType === "pricing") {
    if (locale === "ar")
      return `فهمت طلب الأسعار: ${details}. الأسعار يؤكدها المدير حسب السيناريو؛ لا أعرض أرقاماً غير مؤكدة.`;
    if (locale === "en")
      return `I understood a pricing request: ${details}. A manager confirms the price for the scenario; I won't invent a figure.`;
    return `Понял запрос по стоимости: ${details}. Цену подтвердит менеджер для конкретного сценария — я не буду придумывать сумму.`;
  }
  if (locale === "ar")
    return `فهمت البحث: ${details}. سأعرض فقط الملفات الشخصية من الكتالوج بعد التحقق منها.`;
  if (locale === "en")
    return `I understood the search: ${details}. Only verified profiles from the catalogue should be shown next.`;
  return `Понял поиск: ${details}. Дальше можно показывать только проверенные анкеты из каталога.`;
}

/** Parse a multilingual request without network calls, model guesses or fake inventory. */
export function parseSmartSearch(
  query: string,
  options: SmartSearchOptions = {},
): SmartSearchResult {
  const safeQuery = String(query ?? "")
    .trim()
    .slice(0, MAX_QUERY_LENGTH);
  const locale = detectLocale(safeQuery, options.locale);
  const age = extractAge(safeQuery);
  const filters: SmartSearchFilters = {
    citySlugs: extractCities(safeQuery),
    age,
    languages: extractLanguages(safeQuery),
    period: extractPeriod(safeQuery, options.referenceDate ?? new Date()),
    requestType: requestType(safeQuery),
  };
  const signals = [
    filters.citySlugs.length > 0,
    filters.age !== null,
    filters.languages.length > 0,
    filters.period !== null,
  ].filter(Boolean).length;
  const needsClarification = safeQuery.length === 0 || signals === 0;
  const confidence = signals >= 2 ? "high" : signals === 1 ? "medium" : "low";
  const knownTokens = new Set([
    ...filters.citySlugs.flatMap((slug) => {
      const city = CITIES.find((candidate) => candidate.slug === slug);
      return city ? cityAliases(city).flatMap((alias) => alias.split(" ")) : [];
    }),
    ...filters.languages.flatMap((language) => language.split(" ")),
  ]);
  const unresolved = normalizeText(safeQuery)
    .split(" ")
    .filter((token) => token.length > 2 && !knownTokens.has(token) && !/^\d+$/.test(token))
    .filter((token, index, all) => all.indexOf(token) === index)
    .slice(0, 8);
  return {
    query: safeQuery,
    locale,
    filters,
    needsClarification,
    confidence,
    unresolved,
    reply: replyFor(locale, filters, needsClarification),
  };
}
