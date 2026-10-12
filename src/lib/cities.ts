// Geography model — Russia, UAE and Thailand, built to scale (add an entry to grow coverage).
// City copy is descriptive context only; no invented statistics or claims.

export type Country = "RU" | "AE" | "TH";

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
};

export const COUNTRIES: Record<Country, { ru: string; en: string; ar: string }> = {
  RU: { ru: "Россия", en: "Russia", ar: "روسيا" },
  AE: { ru: "ОАЭ", en: "UAE", ar: "الإمارات" },
  TH: { ru: "Таиланд", en: "Thailand", ar: "تايلاند" },
};

export const CITIES: City[] = [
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

export const getCity = (slug: string): City | undefined => CITIES.find((c) => c.slug === slug);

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
export const countryName = (code: Country, locale: string): string =>
  locale === "ru" ? COUNTRIES[code].ru : locale === "ar" ? COUNTRIES[code].ar : COUNTRIES[code].en;
