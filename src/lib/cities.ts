// Geography model — Russia + UAE, built to scale (add an entry to grow coverage).
// City copy is descriptive context only; no invented statistics or claims.

export type Country = "RU" | "AE";

export type City = {
  slug: string;
  ru: string;
  en: string;
  country: Country;
  /** genitive / prepositional forms for natural Russian headings ("в Москве") */
  ruIn: string;
  timezone: string;
  /** unique short intro per city — avoids duplicate SEO content */
  introRu: string;
  introEn: string;
};

export const COUNTRIES: Record<Country, { ru: string; en: string }> = {
  RU: { ru: "Россия", en: "Russia" },
  AE: { ru: "ОАЭ", en: "UAE" },
};

export const CITIES: City[] = [
  {
    slug: "moscow",
    ru: "Москва",
    en: "Moscow",
    country: "RU",
    ruIn: "в Москве",
    timezone: "GMT+3",
    introRu:
      "Столичный ритм, закрытые рестораны и деловые вечера — сопровождение в Москве для тех, кто ценит безупречный тон и полную приватность.",
    introEn:
      "The capital's tempo, private dining and business evenings — companionship in Moscow for those who value impeccable manners and full discretion.",
  },
  {
    slug: "saint-petersburg",
    ru: "Санкт-Петербург",
    en: "Saint Petersburg",
    country: "RU",
    ruIn: "в Санкт-Петербурге",
    timezone: "GMT+3",
    introRu:
      "Северная столица с её театрами, набережными и особой эстетикой — сопровождение в Санкт-Петербурге для утончённых сценариев.",
    introEn:
      "The northern capital of theatres, embankments and its own aesthetic — companionship in Saint Petersburg for refined occasions.",
  },
  {
    slug: "sochi",
    ru: "Сочи",
    en: "Sochi",
    country: "RU",
    ruIn: "в Сочи",
    timezone: "GMT+3",
    introRu:
      "Море, курортные вечера и приватные резиденции — сопровождение в Сочи для отдыха в высоком стиле.",
    introEn:
      "The sea, resort evenings and private residences — companionship in Sochi for leisure in high style.",
  },
  {
    slug: "ekaterinburg",
    ru: "Екатеринбург",
    en: "Ekaterinburg",
    country: "RU",
    ruIn: "в Екатеринбурге",
    timezone: "GMT+5",
    introRu:
      "Деловой центр Урала — сопровождение в Екатеринбурге для бизнес-визитов и светских мероприятий.",
    introEn:
      "The business heart of the Urals — companionship in Ekaterinburg for corporate visits and social events.",
  },
  {
    slug: "kazan",
    ru: "Казань",
    en: "Kazan",
    country: "RU",
    ruIn: "в Казани",
    timezone: "GMT+3",
    introRu:
      "Город с характером и гастрономией — сопровождение в Казани для визитов, форумов и культурной программы.",
    introEn:
      "A city of character and cuisine — companionship in Kazan for visits, forums and a cultural programme.",
  },
  {
    slug: "novosibirsk",
    ru: "Новосибирск",
    en: "Novosibirsk",
    country: "RU",
    ruIn: "в Новосибирске",
    timezone: "GMT+7",
    introRu:
      "Крупнейший центр Сибири — сопровождение в Новосибирске для деловых поездок и мероприятий.",
    introEn: "Siberia's largest hub — companionship in Novosibirsk for business trips and events.",
  },
  {
    slug: "dubai",
    ru: "Дубай",
    en: "Dubai",
    country: "AE",
    ruIn: "в Дубае",
    timezone: "GMT+4",
    introRu:
      "Международный курорт и деловая столица залива — сопровождение в Дубае для поездок, ужинов и яхт-вечеров на высшем уровне.",
    introEn:
      "An international resort and Gulf business capital — companionship in Dubai for travel, fine dining and yacht evenings at the highest level.",
  },
  {
    slug: "abu-dhabi",
    ru: "Абу-Даби",
    en: "Abu Dhabi",
    country: "AE",
    ruIn: "в Абу-Даби",
    timezone: "GMT+4",
    introRu:
      "Столица ОАЭ с приватной роскошью и культурной программой — сопровождение в Абу-Даби для взыскательных сценариев.",
    introEn:
      "The UAE capital of private luxury and culture — companionship in Abu Dhabi for the most discerning occasions.",
  },
];

export const getCity = (slug: string): City | undefined => CITIES.find((c) => c.slug === slug);

export const cityBySlug = (): Record<string, City> =>
  Object.fromEntries(CITIES.map((c) => [c.slug, c]));

/** Plain name list (Russian) for select inputs / filters. */
export const CITY_NAMES = CITIES.map((c) => c.ru);

export const LANGUAGES = [
  "Русский",
  "Английский",
  "Арабский",
  "Французский",
  "Итальянский",
  "Испанский",
  "Немецкий",
] as const;

export type Availability = "available" | "limited" | "unavailable";

/**
 * Discreet availability marker: the colour of a small status dot (a Tailwind
 * background class). Human labels come from the i18n dictionary.
 */
export const AVAILABILITY_TONE: Record<Availability, string> = {
  available: "bg-brand",
  limited: "bg-signal-limited",
  unavailable: "bg-signal-off",
};

/**
 * Display label for a language stored in profile data (stored in Russian).
 * Unknown values are returned unchanged, so owner-entered data always renders.
 */
const LANGUAGE_EN: Record<string, string> = {
  Русский: "Russian",
  Английский: "English",
  Арабский: "Arabic",
  Французский: "French",
  Итальянский: "Italian",
  Испанский: "Spanish",
  Немецкий: "German",
};

export const languageLabel = (lang: string, locale: string): string =>
  locale === "ru" ? lang : (LANGUAGE_EN[lang] ?? lang);

/** Localised city name, falling back to the raw slug for unknown cities. */
export const cityName = (slug: string, locale: string): string => {
  const c = getCity(slug);
  if (!c) return slug;
  return locale === "ru" ? c.ru : c.en;
};
