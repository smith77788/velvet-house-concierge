// Geography model. The built-in countries and cities live below; the owner adds
// more from the admin panel ("География"), stored in settings and merged in at
// runtime by applyGeography(). City copy is descriptive context only; no
// invented statistics or claims.

/** Country code: ISO-like ("RU", "AE"), or one the owner created in the admin panel. */
export type Country = string;

export type City = {
  slug: string;
  ru: string;
  en: string;
  ar: string;
  country: Country;
  /** genitive / prepositional forms for natural Russian headings ("в Москве") */
  ruIn: string;
  timezone: string;
  /** unique short intro per city — avoids duplicate SEO content */
  introRu: string;
  introEn: string;
  introAr: string;
  /**
   * Cover of the city card: the owner's photo from the admin panel, else the
   * built-in illustration (public/cities/<slug>.svg), else the shared one.
   */
  image?: string;
};

/** Built-in city illustrations (scripts/city-art/generate.mjs). */
export const DEFAULT_CITY_IMAGE = "/cities/default.svg";
const builtinImage = (slug: string) => `/cities/${slug}.svg`;

export type CountryNames = { ru: string; en: string; ar: string };

const BUILTIN_COUNTRIES: Record<Country, CountryNames> = {
  RU: { ru: "Россия", en: "Russia", ar: "روسيا" },
  AE: { ru: "ОАЭ", en: "UAE", ar: "الإمارات" },
  TH: { ru: "Таиланд", en: "Thailand", ar: "تايلاند" },
};

const BUILTIN_CITIES: City[] = [
  {
    slug: "moscow",
    ru: "Москва",
    en: "Moscow",
    ar: "موسكو",
    country: "RU",
    ruIn: "в Москве",
    timezone: "GMT+3",
    introRu:
      "Столичный ритм, закрытые рестораны и деловые вечера — сопровождение в Москве для тех, кто ценит безупречный тон и полную приватность.",
    introEn:
      "The capital's tempo, private dining and business evenings — companionship in Moscow for those who value impeccable manners and full discretion.",
    introAr:
      "إيقاع العاصمة والمطاعم الخاصة وأمسيات الأعمال — مرافقة في موسكو لمن يقدّر الأسلوب الرفيع والخصوصية التامة.",
  },
  {
    slug: "saint-petersburg",
    ru: "Санкт-Петербург",
    en: "Saint Petersburg",
    ar: "سانت بطرسبرغ",
    country: "RU",
    ruIn: "в Санкт-Петербурге",
    timezone: "GMT+3",
    introRu:
      "Северная столица с её театрами, набережными и особой эстетикой — сопровождение в Санкт-Петербурге для утончённых сценариев.",
    introEn:
      "The northern capital of theatres, embankments and its own aesthetic — companionship in Saint Petersburg for refined occasions.",
    introAr:
      "العاصمة الشمالية بمسارحها وضفافها وجمالياتها الخاصة — مرافقة في سانت بطرسبرغ للمناسبات الراقية.",
  },
  {
    slug: "sochi",
    ru: "Сочи",
    en: "Sochi",
    ar: "سوتشي",
    country: "RU",
    ruIn: "в Сочи",
    timezone: "GMT+3",
    introRu:
      "Море, курортные вечера и приватные резиденции — сопровождение в Сочи для отдыха в высоком стиле.",
    introEn:
      "The sea, resort evenings and private residences — companionship in Sochi for leisure in high style.",
    introAr: "البحر وأمسيات المنتجعات والإقامات الخاصة — مرافقة في سوتشي لعطلة بأسلوب رفيع.",
  },
  {
    slug: "ekaterinburg",
    ru: "Екатеринбург",
    en: "Ekaterinburg",
    ar: "يكاترينبورغ",
    country: "RU",
    ruIn: "в Екатеринбурге",
    timezone: "GMT+5",
    introRu:
      "Деловой центр Урала — сопровождение в Екатеринбурге для бизнес-визитов и светских мероприятий.",
    introEn:
      "The business heart of the Urals — companionship in Ekaterinburg for corporate visits and social events.",
    introAr:
      "قلب الأعمال في جبال الأورال — مرافقة في يكاترينبورغ لزيارات العمل والمناسبات الاجتماعية.",
  },
  {
    slug: "kazan",
    ru: "Казань",
    en: "Kazan",
    ar: "قازان",
    country: "RU",
    ruIn: "в Казани",
    timezone: "GMT+3",
    introRu:
      "Город с характером и гастрономией — сопровождение в Казани для визитов, форумов и культурной программы.",
    introEn:
      "A city of character and cuisine — companionship in Kazan for visits, forums and a cultural programme.",
    introAr:
      "مدينة ذات طابع مميز ومطبخ غني — مرافقة في قازان للزيارات والمنتديات والبرامج الثقافية.",
  },
  {
    slug: "novosibirsk",
    ru: "Новосибирск",
    en: "Novosibirsk",
    ar: "نوفوسيبيرسك",
    country: "RU",
    ruIn: "в Новосибирске",
    timezone: "GMT+7",
    introRu:
      "Крупнейший центр Сибири — сопровождение в Новосибирске для деловых поездок и мероприятий.",
    introEn: "Siberia's largest hub — companionship in Novosibirsk for business trips and events.",
    introAr: "أكبر مركز في سيبيريا — مرافقة في نوفوسيبيرسك لرحلات العمل والفعاليات.",
  },
  {
    slug: "dubai",
    ru: "Дубай",
    en: "Dubai",
    ar: "دبي",
    country: "AE",
    ruIn: "в Дубае",
    timezone: "GMT+4",
    introRu:
      "Международный курорт и деловая столица залива — сопровождение в Дубае для поездок, ужинов и яхт-вечеров на высшем уровне.",
    introEn:
      "An international resort and Gulf business capital — companionship in Dubai for travel, fine dining and yacht evenings at the highest level.",
    introAr:
      "منتجع عالمي وعاصمة أعمال في الخليج — مرافقة في دبي للسفر والعشاء الفاخر وأمسيات اليخوت على أعلى مستوى.",
  },
  {
    slug: "abu-dhabi",
    ru: "Абу-Даби",
    en: "Abu Dhabi",
    ar: "أبوظبي",
    country: "AE",
    ruIn: "в Абу-Даби",
    timezone: "GMT+4",
    introRu:
      "Столица ОАЭ с приватной роскошью и культурной программой — сопровождение в Абу-Даби для взыскательных сценариев.",
    introEn:
      "The UAE capital of private luxury and culture — companionship in Abu Dhabi for the most discerning occasions.",
    introAr:
      "عاصمة الإمارات بفخامتها الهادئة وبرامجها الثقافية — مرافقة في أبوظبي لأكثر المناسبات تميّزًا.",
  },
  {
    slug: "phuket",
    ru: "Пхукет",
    en: "Phuket",
    ar: "بوكيت",
    country: "TH",
    ruIn: "на Пхукете",
    timezone: "GMT+7",
    introRu:
      "Тропический остров с виллами, пляжными клубами и яхтенными маршрутами — сопровождение на Пхукете для приватного отдыха и ярких вечеров.",
    introEn:
      "A tropical island of private villas, beach clubs and yacht routes — companionship in Phuket for discreet escapes and memorable evenings.",
    introAr:
      "جزيرة استوائية تضم الفلل الخاصة والنوادي الشاطئية ورحلات اليخوت — مرافقة في بوكيت لإقامة خاصة وأمسيات لا تُنسى.",
  },
];

for (const c of BUILTIN_CITIES) c.image = builtinImage(c.slug);

/** Countries and cities the owner added in the admin panel (stored in settings). */
export type GeographyExtra = {
  countries: Array<CountryNames & { code: Country }>;
  cities: City[];
  /** The owner's cover photo per city slug, built-in cities included. */
  covers?: Record<string, string>;
};

export const EMPTY_GEOGRAPHY: GeographyExtra = { countries: [], cities: [], covers: {} };

// One shared copy per JS realm: the bot and the pages load separate copies of
// this module on the server, and an owner's edit must reach both at once.
type GeoHolder = typeof globalThis & {
  __tcGeo?: { cities: City[]; countries: Record<Country, CountryNames> };
};
const geoHolder = globalThis as GeoHolder;
geoHolder.__tcGeo ??= { cities: [...BUILTIN_CITIES], countries: { ...BUILTIN_COUNTRIES } };

/** Every served city: built-in first, then the owner's, each country grouped. */
export const CITIES: City[] = geoHolder.__tcGeo.cities;
export const COUNTRIES: Record<Country, CountryNames> = geoHolder.__tcGeo.countries;

export const isBuiltinCity = (slug: string): boolean => BUILTIN_CITIES.some((c) => c.slug === slug);
export const isBuiltinCountry = (code: string): boolean => code in BUILTIN_COUNTRIES;

/**
 * Merge the owner's countries and cities into CITIES / COUNTRIES in place, so
 * every module that imported them sees the change. Idempotent: the result
 * depends only on `extra`. Built-in entries can't be overridden.
 */
export function applyGeography(extra: GeographyExtra | null | undefined): void {
  const countries: Record<Country, CountryNames> = { ...BUILTIN_COUNTRIES };
  for (const c of extra?.countries ?? []) {
    if (!(c.code in countries)) countries[c.code] = { ru: c.ru, en: c.en, ar: c.ar };
  }
  const seen = new Set(BUILTIN_CITIES.map((c) => c.slug));
  const added = (extra?.cities ?? []).filter((c) => {
    if (seen.has(c.slug) || !(c.country in countries)) return false;
    seen.add(c.slug);
    return true;
  });
  // Keep each country's cities together: built-in order, then new ones.
  const order = Object.keys(countries);
  const covers = extra?.covers ?? {};
  const merged = [...BUILTIN_CITIES, ...added]
    .sort((a, b) => order.indexOf(a.country) - order.indexOf(b.country))
    // Copies: the built-in entries keep their own illustration.
    .map((c) => ({ ...c, image: covers[c.slug] || c.image || DEFAULT_CITY_IMAGE }));
  CITIES.splice(0, CITIES.length, ...merged);
  for (const key of Object.keys(COUNTRIES)) if (!(key in countries)) delete COUNTRIES[key];
  Object.assign(COUNTRIES, countries);
}

export const getCity = (slug: string): City | undefined => CITIES.find((c) => c.slug === slug);

/** The picture of a city card: owner's photo, built-in illustration or the shared one. */
export const cityImage = (slug: string): string => getCity(slug)?.image || DEFAULT_CITY_IMAGE;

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

const LANGUAGE_AR: Record<string, string> = {
  Русский: "الروسية",
  Английский: "الإنجليزية",
  Арабский: "العربية",
  Французский: "الفرنسية",
  Итальянский: "الإيطالية",
  Испанский: "الإسبانية",
  Немецкий: "الألمانية",
};

export const languageLabel = (lang: string, locale: string): string =>
  locale === "ru"
    ? lang
    : ((locale === "ar" ? LANGUAGE_AR[lang] : undefined) ?? LANGUAGE_EN[lang] ?? lang);

/** Localised city name, falling back to the raw slug for unknown cities. */
export const cityName = (slug: string, locale: string): string => {
  const c = getCity(slug);
  if (!c) return slug;
  return locale === "ru" ? c.ru : locale === "ar" ? c.ar : c.en;
};

/** Localised city intro (unique per city, used on landing pages and meta). */
export const cityIntro = (c: City, locale: string): string =>
  locale === "ru" ? c.introRu : locale === "ar" ? c.introAr : c.introEn;

/** Localised country name. */
export const countryName = (code: Country, locale: string): string => {
  const c = COUNTRIES[code];
  if (!c) return code;
  return locale === "ru" ? c.ru : locale === "ar" ? c.ar : c.en;
};
