import { CITIES, LANGUAGES, type City } from "@/lib/cities";

/** Languages understood by the concierge. Values match the profile database. */
export type SmartSearchLocale = "ru" | "en" | "ar";

export type SmartSearchRequestType =
  "profile_search" | "availability_check" | "pricing" | "booking" | "general";

export type SmartSearchAge = { min: number; max: number };

export type SmartSearchPeriodKind =
  "date" | "range" | "today" | "tomorrow" | "this_week" | "next_week" | "weekend" | "weekday";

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
  /** A catalogue-safe availability intent, never a promise of inventory. */
  availability: "available" | "limited" | "unavailable" | null;
  requestType: SmartSearchRequestType;
};

export type SmartSearchUnresolvedFilter = {
  field: "city" | "date" | "language" | "availability" | "other";
  value: string;
  reason:
    "unknown_city" | "unsupported_date" | "unknown_language" | "unknown_availability" | "unmapped";
  explanation: string;
};

// The temporary intersection keeps older consumers that only call `.join()`
// assignable while newer consumers can render the structured `.value` data.
type SmartSearchUnresolvedCompat = SmartSearchUnresolvedFilter[] & string[];

export type SmartSearchHandoff = {
  required: boolean;
  reason: "clarification" | "manager_required";
  /** Explicitly concierge-only; this parser never creates a booking/payment. */
  target: "concierge";
  message: string;
};

export type SmartSearchResult = {
  query: string;
  locale: SmartSearchLocale;
  filters: SmartSearchFilters;
  /** True when a human should ask a follow-up before showing a selection. */
  needsClarification: boolean;
  /** Never implies inventory exists; it only describes parser certainty. */
  confidence: "high" | "medium" | "low";
  /** Explainable values not mapped to a safe known filter. Never used as results. */
  unresolved: SmartSearchUnresolvedCompat;
  /** Alias for consumers that render a dedicated filter-review surface. */
  unresolvedFilters: SmartSearchUnresolvedFilter[];
  /** Safe next step when a human must clarify or handle the request. */
  handoff: SmartSearchHandoff | null;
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

function normalizeSearchDigits(value: string): string {
  return value.replace(/[０-９٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    const offset = code >= 0xff10 ? code - 0xff10 : code >= 0x06f0 ? code - 0x06f0 : code - 0x0660;
    return String(offset);
  });
}

function normalizeText(value: string): string {
  return normalizeSearchDigits(value)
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
  const normalized = normalizeSearchDigits(query)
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
    aliases: [
      "русский",
      "русская",
      "русски",
      "русском",
      "по русски",
      "russian",
      "russki",
      "ru",
      "الروسية",
    ],
  },
  {
    canonical: "Английский",
    aliases: [
      "английский",
      "английская",
      "английски",
      "английском",
      "по английски",
      "англ",
      "english",
      "en",
      "الإنجليزية",
    ],
  },
  {
    canonical: "Арабский",
    aliases: [
      "арабский",
      "арабская",
      "арабски",
      "арабском",
      "по арабски",
      "араб",
      "arabic",
      "العربية",
      "عربي",
      "ar",
    ],
  },
  {
    canonical: "Французский",
    aliases: [
      "французский",
      "французская",
      "французски",
      "французском",
      "по французски",
      "french",
      "français",
      "fr",
      "الفرنسية",
    ],
  },
  {
    canonical: "Итальянский",
    aliases: [
      "итальянский",
      "итальянская",
      "итальянски",
      "итальянском",
      "по итальянски",
      "italian",
      "italiano",
      "it",
      "الإيطالية",
    ],
  },
  {
    canonical: "Испанский",
    aliases: [
      "испанский",
      "испанская",
      "испански",
      "испанском",
      "по испански",
      "spanish",
      "español",
      "es",
      "الإسبانية",
    ],
  },
  {
    canonical: "Немецкий",
    aliases: [
      "немецкий",
      "немецкая",
      "немецки",
      "немецком",
      "по немецки",
      "german",
      "deutsch",
      "de",
      "الألمانية",
    ],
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

const AVAILABILITY_ALIASES: Array<{
  status: NonNullable<SmartSearchFilters["availability"]>;
  aliases: string[];
}> = [
  {
    status: "available",
    aliases: [
      "свободна",
      "свободен",
      "свободны",
      "доступна",
      "доступен",
      "есть время",
      "available",
      "free",
      "open",
      "متاحة",
      "متاح",
      "فاضية",
    ],
  },
  {
    status: "limited",
    aliases: [
      "ограниченно",
      "по записи",
      "ограниченная доступность",
      "limited",
      "on request",
      "بحجز",
      "بالحجز",
      "محدودة",
    ],
  },
  {
    status: "unavailable",
    aliases: [
      "занята",
      "занят",
      "нет мест",
      "недоступна",
      "недоступен",
      "busy",
      "booked",
      "unavailable",
      "not available",
      "غير متاحة",
      "غير متاح",
      "مشغولة",
      "محجوزة",
    ],
  },
];

function extractAvailability(
  query: string,
): NonNullable<SmartSearchFilters["availability"]> | null {
  const text = normalizeText(query);
  for (const candidate of AVAILABILITY_ALIASES) {
    if (candidate.aliases.some((alias) => hasPhrase(text, alias))) return candidate.status;
  }
  return null;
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
  const dateInput = normalizeSearchDigits(query)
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
    [
      "на следующей неделе",
      "следующая неделя",
      "next week",
      "الأسبوع القادم",
      "الاسبوع القادم",
    ].some((x) => hasPhrase(text, x))
  ) {
    const from = addDays(mondayOfWeek(today), 7);
    return period("next_week", from, addDays(from, 6));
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
      "занята",
      "занят",
      "недоступна",
      "недоступен",
      "available",
      "availability",
      "busy",
      "booked",
      "unavailable",
      "متاحة",
      "متاح",
      "غير متاحة",
      "غير متاح",
      "مشغولة",
      "محجوزة",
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

const SEARCH_FILLER_WORDS = [
  "ищу",
  "нужна",
  "нужен",
  "нужны",
  "девушка",
  "девушки",
  "модель",
  "модели",
  "покажи",
  "покажите",
  "хочу",
  "мне",
  "пожалуйста",
  "в",
  "из",
  "на",
  "для",
  "с",
  "и",
  "или",
  "от",
  "до",
  "кто",
  "которая",
  "который",
  "говорит",
  "говорю",
  "говорят",
  "по",
  "этой",
  "этом",
  "неделе",
  "неделю",
  "сегодня",
  "завтра",
  "выходные",
  "find",
  "looking",
  "search",
  "show",
  "me",
  "need",
  "want",
  "girl",
  "girls",
  "model",
  "models",
  "please",
  "in",
  "from",
  "at",
  "on",
  "for",
  "with",
  "and",
  "or",
  "who",
  "speaks",
  "speak",
  "speaking",
  "this",
  "week",
  "today",
  "tomorrow",
  "weekend",
  "أبحث",
  "ابحث",
  "أريد",
  "اريد",
  "ابغى",
  "فتاة",
  "فتيات",
  "موديل",
  "عارضة",
  "وريني",
  "في",
  "من",
  "على",
  "هذا",
  "هذه",
  "الأسبوع",
  "الاسبوع",
  "اليوم",
  "غدا",
  "و",
  "أو",
  "مع",
  "تتحدث",
  "يتحدث",
  "لغة",
];

const SEARCH_CITY_CUES = ["в", "из", "in", "from", "at", "في", "من"];
const SEARCH_LANGUAGE_CUES = [
  "язык",
  "языки",
  "говорит",
  "говорю",
  "говорят",
  "speaks",
  "speak",
  "speaking",
  "language",
  "languages",
  "يتحدث",
  "تتحدث",
  "لغة",
  "لغات",
];

function tokenSet(values: string[]): Set<string> {
  return new Set(values.flatMap((value) => normalizeText(value).split(" ").filter(Boolean)));
}

function allKnownSearchTokens(): Set<string> {
  return tokenSet([
    ...SEARCH_FILLER_WORDS,
    ...LANGUAGE_ALIASES.flatMap((language) => language.aliases),
    ...AVAILABILITY_ALIASES.flatMap((candidate) => candidate.aliases),
    ...WEEKDAYS.flatMap((weekday) => weekday.names),
    ...MONTHS.flatMap((month) => month.names),
    "возраст",
    "возрастом",
    "лет",
    "года",
    "год",
    "age",
    "aged",
    "years",
    "year",
    "old",
    "yrs",
    "yo",
    "y",
    "سنة",
    "سنوات",
    "عام",
    "свободна",
    "доступность",
    "available",
    "availability",
    "цена",
    "цены",
    "стоимость",
    "сколько",
    "price",
    "prices",
    "cost",
    "how much",
    "забронировать",
    "бронь",
    "заказать",
    "book",
    "reserve",
    "reservation",
    "حجز",
    "احجز",
  ]);
}

function candidateAfterCue(tokens: string[], cues: string[], known: Set<string>): string | null {
  const cueTokens = cues.map((cue) => normalizeText(cue).split(" ").filter(Boolean));
  for (let index = 0; index < tokens.length; index += 1) {
    const cue = cueTokens.find(
      (candidate) =>
        candidate.length > 0 &&
        candidate.every((token, offset) => tokens[index + offset] === token),
    );
    if (!cue) continue;
    const candidate: string[] = [];
    for (const token of tokens.slice(index + cue.length, index + cue.length + 4)) {
      if (known.has(token) || /^\d+$/.test(token)) {
        if (candidate.length > 0) break;
        continue;
      }
      candidate.push(token);
    }
    if (candidate.length > 0) return candidate.join(" ");
  }
  return null;
}

function unresolvedExplanation(
  locale: SmartSearchLocale,
  value: string,
  reason: SmartSearchUnresolvedFilter["reason"],
): string {
  if (locale === "ar") {
    if (reason === "unknown_city") return `لم أتعرف على المدينة «${value}».`;
    if (reason === "unknown_language") return `لم أتعرف على اللغة «${value}».`;
    if (reason === "unsupported_date") return `لم أستطع تحويل التاريخ «${value}» إلى فترة آمنة.`;
    if (reason === "unknown_availability") return `حالة التوفر «${value}» غير واضحة.`;
    return `لم أستطع ربط «${value}» بمرشح آمن.`;
  }
  if (locale === "en") {
    if (reason === "unknown_city") return `I don't recognise the city “${value}”.`;
    if (reason === "unknown_language") return `I don't recognise the language “${value}”.`;
    if (reason === "unsupported_date") return `I couldn't safely convert the date “${value}”.`;
    if (reason === "unknown_availability") return `The availability status “${value}” is unclear.`;
    return `I couldn't map “${value}” to a safe filter.`;
  }
  if (reason === "unknown_city") return `Я не распознал город «${value}».`;
  if (reason === "unknown_language") return `Я не распознал язык «${value}».`;
  if (reason === "unsupported_date") return `Я не смог безопасно преобразовать дату «${value}».`;
  if (reason === "unknown_availability") return `Статус доступности «${value}» неясен.`;
  return `Я не смог связать «${value}» с безопасным фильтром.`;
}

function extractUnresolved(
  query: string,
  filters: SmartSearchFilters,
  locale: SmartSearchLocale,
): SmartSearchUnresolvedFilter[] {
  const text = normalizeText(query);
  const tokens = text.split(" ").filter(Boolean);
  const known = allKnownSearchTokens();
  for (const city of CITIES)
    for (const alias of cityAliases(city)) for (const token of alias.split(" ")) known.add(token);
  for (const language of filters.languages)
    for (const token of language.toLocaleLowerCase().split(" ")) known.add(token);
  const found: SmartSearchUnresolvedFilter[] = [];
  const add = (
    field: SmartSearchUnresolvedFilter["field"],
    value: string,
    reason: SmartSearchUnresolvedFilter["reason"],
  ) => {
    if (!value || found.some((item) => item.field === field && item.value === value)) return;
    found.push({
      field,
      value,
      reason,
      explanation: unresolvedExplanation(locale, value, reason),
      toString: () => value,
    } as SmartSearchUnresolvedFilter);
  };

  const cityCandidate = candidateAfterCue(tokens, SEARCH_CITY_CUES, known);
  if (cityCandidate && filters.citySlugs.length === 0) add("city", cityCandidate, "unknown_city");
  const languageCandidate = candidateAfterCue(tokens, SEARCH_LANGUAGE_CUES, known);
  if (languageCandidate && filters.languages.length === 0)
    add("language", languageCandidate, "unknown_language");

  const unsupportedDate = text.match(
    /(?:следующ(?:ая|ую|ей)\s+недел(?:я|ю)|next\s+month|следующ(?:ий|ую)\s+месяц|الشهر\s+القادم)/u,
  );
  if (unsupportedDate && !filters.period) add("date", unsupportedDate[0], "unsupported_date");

  const availabilityCandidate = candidateAfterCue(
    tokens,
    ["доступность", "availability", "حالة التوفر", "التوفر"],
    known,
  );
  if (availabilityCandidate && !filters.availability)
    add("availability", availabilityCandidate, "unknown_availability");

  return found.slice(0, 8);
}

function handoffFor(
  locale: SmartSearchLocale,
  filters: SmartSearchFilters,
  unresolved: SmartSearchUnresolvedFilter[],
  needsClarification: boolean,
): SmartSearchHandoff | null {
  if (filters.requestType === "pricing" || filters.requestType === "booking") {
    const message =
      locale === "ar"
        ? "سأحوّل هذا الطلب إلى موظف الاستقبال؛ لم يتم تأكيد السعر أو الحجز تلقائياً."
        : locale === "en"
          ? "I’ll hand this request to the concierge; no price or booking is confirmed automatically."
          : "Передам запрос консьержу: цена и бронирование автоматически не подтверждаются.";
    return { required: true, reason: "manager_required", target: "concierge", message };
  }
  if (unresolved.length === 0 && !needsClarification) return null;
  const message =
    locale === "ar"
      ? "أحتاج توضيح هذه المرشحات قبل عرض أي ملفات شخصية."
      : locale === "en"
        ? "I need one clarification before showing any profiles."
        : "Нужно уточнить эти фильтры перед показом анкет.";
  return { required: true, reason: "clarification", target: "concierge", message };
}

function replyFor(
  locale: SmartSearchLocale,
  filters: SmartSearchFilters,
  needsClarification: boolean,
  unresolved: SmartSearchUnresolvedFilter[],
): string {
  const hasCriteria =
    filters.citySlugs.length > 0 ||
    filters.age !== null ||
    filters.languages.length > 0 ||
    filters.period !== null ||
    filters.availability !== null;
  if (unresolved.length > 0) {
    const reasons = unresolved.map((item) => item.explanation).join(" ");
    if (locale === "ar") return `${reasons} يرجى التوضيح قبل عرض أي ملفات شخصية.`;
    if (locale === "en") return `${reasons} Please clarify before I show any profiles.`;
    return `${reasons} Уточните запрос перед показом анкет.`;
  }
  if (!hasCriteria || needsClarification) {
    if (locale === "ar")
      return "أستطيع البحث بالمدينة والعمر واللغة والتاريخ والتوفر. اكتب مثلاً: دبي، 25 سنة، الإنجليزية هذا الأسبوع.";
    if (locale === "en")
      return "I can search by city, age, language, date and availability. For example: Dubai, 25 yo, English, this week.";
    return "Я могу искать по городу, возрасту, языку, дате и доступности. Например: Дубай, 25 лет, английский, на этой неделе.";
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
    filters.availability
      ? locale === "ar"
        ? `التوفر: ${filters.availability}`
        : locale === "en"
          ? `availability: ${filters.availability}`
          : `доступность: ${filters.availability}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (filters.requestType === "pricing") {
    if (locale === "ar")
      return `فهمت طلب الأسعار: ${details}. سأحوّله إلى المدير؛ لا أعرض أرقاماً غير مؤكدة.`;
    if (locale === "en")
      return `I understood a pricing request: ${details}. I’ll hand it to a manager; I won't invent a figure.`;
    return `Понял запрос по стоимости: ${details}. Передам его менеджеру — я не буду придумывать сумму.`;
  }
  if (filters.requestType === "booking") {
    if (locale === "ar")
      return `فهمت طلب الحجز: ${details}. سأحوّله إلى موظف الاستقبال، ولم يتم الحجز بعد.`;
    if (locale === "en")
      return `I understood the booking request: ${details}. I’ll hand it to the concierge; it is not booked yet.`;
    return `Понял запрос на бронирование: ${details}. Передам его консьержу — бронирование ещё не подтверждено.`;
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
    availability: extractAvailability(safeQuery),
    requestType: requestType(safeQuery),
  };
  const unresolved = extractUnresolved(safeQuery, filters, locale);
  const signals = [
    filters.citySlugs.length > 0,
    filters.age !== null,
    filters.languages.length > 0,
    filters.period !== null,
    filters.availability !== null,
  ].filter(Boolean).length;
  const needsClarification = safeQuery.length === 0 || signals === 0 || unresolved.length > 0;
  const confidence =
    unresolved.length > 0 ? "low" : signals >= 2 ? "high" : signals === 1 ? "medium" : "low";
  const handoff = handoffFor(locale, filters, unresolved, needsClarification);
  return {
    query: safeQuery,
    locale,
    filters,
    needsClarification,
    confidence,
    unresolved: unresolved as unknown as SmartSearchUnresolvedCompat,
    unresolvedFilters: unresolved,
    handoff,
    reply: replyFor(locale, filters, needsClarification, unresolved),
  };
}
