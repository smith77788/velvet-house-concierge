import type { PriceGuide } from "./price-guide";
import type { ContactVisibility } from "./contacts";
import { cityName, countryName, getCity, languageLabel, type Availability } from "./cities";
import { isDayKey, profileAvailableOnDay, type BusyDaysByProfile } from "./calendar";
import { profileCitySlugs, profileMatchesCity, type ProfileLocation } from "./profile-locations";
import type { TrustRole, TrustStatus } from "./trust-policy";
import type { EffectiveProfileService } from "./profile-services";
import { similarTo } from "./recommend";

// Client-facing profile shape. Data comes from the DB at runtime (mapped in
// catalog.server.ts); when no DB is configured the placeholders below are used
// so the app still renders in local dev.

export type ProfileChecks = {
  /** Latest approved video check (ISO), or null. */
  videoAt: string | null;
  /** A manager confirmed the age (18+) by a document. */
  age: boolean;
  /** Every photo passed the uniqueness check (no copy in another profile). */
  photosUnique: boolean;
  /** When the photo uniqueness read-model was last recomputed, or null. */
  photosCheckedAt?: string | null;
};

export type ProfileRow = {
  id: string;
  name: string;
  age: number;
  /** Optional boundary status; legacy/placeholder rows are treated as public. */
  status?: "draft" | "published";
  citySlug: string;
  locations: ProfileLocation[];
  languages: string[];
  interests: string[];
  shortIntro: string;
  bio: string;
  heightCm: number | null;
  weightKg?: number | null;
  bust?: string;
  measurements?: string;
  details?: Array<{ label: string; value: string }>;
  /** Agency price guide ("from 30 000 ₽ for 2 hours"); absent = on request. */
  priceGuide?: PriceGuide | null;
  /** Last change by the agency (ISO), for the "updated N days ago" line. */
  updatedAt?: string | null;
  availability: Availability;
  travelAvailable: boolean;
  featured: boolean;
  /** Raised to the top by the agency: listed first and marked "Top". */
  top: boolean;
  heroImageUrl: string | null;
  gallery: string[];
  /** Closed catalogue (club members only). */
  closed?: boolean;
  /** Who placed the profile (self-declared, not a verification): model / agency. */
  ownerKind?: "model" | "agency" | "manager" | "house" | null;
  /** Conservative public trust state; never inferred from Telegram login alone. */
  trustStatus: TrustStatus;
  trustRole: TrustRole | null;
  trustReviewedAt?: string | null;
  trustValidUntil?: string | null;
  /** Checks a guest can see: video check date, age confirmed, unique photos. */
  checks?: ProfileChecks;
  /** A client can write to the model in the anonymous bot chat. */
  chat?: boolean;
  /** The profile has private contacts shown under this rule (never the data itself). */
  contactsVisibility?: ContactVisibility | null;
  /** Neutral service formats separately confirmed for the companion's time. */
  includedServices?: EffectiveProfileService[];
};

const mk = (
  p: Partial<ProfileRow> & Pick<ProfileRow, "id" | "name" | "age" | "citySlug">,
): ProfileRow => ({
  languages: ["Русский", "Английский"],
  interests: [],
  shortIntro: "",
  bio: "",
  heightCm: null,
  weightKg: null,
  bust: "",
  measurements: "",
  details: [],
  availability: "available",
  travelAvailable: true,
  featured: false,
  top: false,
  heroImageUrl: null,
  gallery: [],
  locations: [{ citySlug: p.citySlug, primary: true, order: 0 }],
  trustStatus: "unverified",
  trustRole: null,
  trustReviewedAt: null,
  trustValidUntil: null,
  includedServices: [],
  ...p,
});

// Placeholder catalogue — shown only when the DB is empty/unavailable.
export const PLACEHOLDER_PROFILES: ProfileRow[] = [
  mk({
    id: "p1",
    name: "Алиса",
    age: 24,
    citySlug: "moscow",
    featured: true,
    languages: ["Русский", "Английский", "Французский"],
    interests: ["Искусство", "Гастрономия", "Путешествия"],
    shortIntro: "Утончённая спутница для светских вечеров и деловых встреч.",
    bio: "Демонстрационная анкета-заглушка. Реальные анкеты загружает владелец через бота.",
    heightCm: 175,
  }),
  mk({
    id: "p2",
    name: "Виктория",
    age: 27,
    citySlug: "moscow",
    featured: true,
    languages: ["Русский", "Английский", "Итальянский"],
    interests: ["Мода", "Театр", "Вина"],
    shortIntro: "Элегантность и безупречные манеры для любого формата.",
    bio: "Демонстрационная анкета-заглушка. Реальные анкеты загружает владелец через бота.",
    heightCm: 170,
  }),
  mk({
    id: "p3",
    name: "София",
    age: 23,
    citySlug: "saint-petersburg",
    featured: true,
    languages: ["Русский", "Английский"],
    interests: ["Классическая музыка", "Литература", "Балет"],
    shortIntro: "Спутница с петербургской эстетикой и лёгкостью в общении.",
    bio: "Демонстрационная анкета-заглушка. Реальные анкеты загружает владелец через бота.",
    heightCm: 168,
  }),
  mk({
    id: "p4",
    name: "Даниэла",
    age: 26,
    citySlug: "dubai",
    featured: true,
    languages: ["Русский", "Английский", "Арабский"],
    interests: ["Курорты", "Fine dining", "Автомобили"],
    shortIntro: "Международный опыт и безупречный сервис в Дубае.",
    bio: "Демонстрационная анкета-заглушка. Реальные анкеты загружает владелец через бота.",
    heightCm: 176,
  }),
  mk({
    id: "p5",
    name: "Лея",
    age: 28,
    citySlug: "abu-dhabi",
    languages: ["Английский", "Русский", "Французский"],
    interests: ["Культура", "Гастрономия", "Искусство"],
    shortIntro: "Спокойная роскошь и такт для взыскательных сценариев.",
    bio: "Демонстрационная анкета-заглушка. Реальные анкеты загружает владелец через бота.",
    availability: "limited",
    heightCm: 171,
  }),
  mk({
    id: "p6",
    name: "Кристина",
    age: 25,
    citySlug: "sochi",
    languages: ["Русский", "Английский"],
    interests: ["Море", "Теннис", "SPA"],
    shortIntro: "Курортное настроение и безупречные манеры.",
    bio: "Демонстрационная анкета-заглушка. Реальные анкеты загружает владелец через бота.",
    heightCm: 169,
  }),
];

const PLACEHOLDER_PROFILE_IDS = new Set(PLACEHOLDER_PROFILES.map((profile) => profile.id));

/** Demo records are a local preview aid and must never be presented as real inventory. */
export function isPlaceholderProfile(id: string): boolean {
  return PLACEHOLDER_PROFILE_IDS.has(id);
}

export type ProfileFilter = {
  city?: string;
  citySlugs?: readonly string[];
  language?: string;
  languages?: readonly string[];
  age?: { min: number; max: number } | null;
  /** Height band in cm; profiles without a height are left out while it is set. */
  height?: { min: number; max: number } | null;
  availability?: string;
  travel?: boolean;
  search?: string;
  featuredOnly?: boolean;
  limit?: number;
  /** Optional date-aware filter. Unknown calendars are kept visible. */
  requestedDay?: string | null;
  busyDaysByProfile?: BusyDaysByProfile;
};

/** Lower case, "ё" → "е", punctuation as spaces: "Алёна, Москва" → "алена москва". */
export function normalizeSearch(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * A query word also finds its other grammatical forms: "Москве" finds
 * "Москва", "английский" finds "английским". Long words drop their ending.
 */
function searchStem(word: string): string {
  if (word.length >= 6) return word.slice(0, -2);
  if (word.length === 5) return word.slice(0, -1);
  return word;
}

/** Everything a guest may type to find a profile, in every site language. */
function searchText(p: ProfileRow): string {
  const cities = profileCitySlugs(p).flatMap((slug) => {
    const city = getCity(slug);
    return [
      cityName(slug, "ru"),
      cityName(slug, "en"),
      cityName(slug, "ar"),
      city?.ruIn ?? "",
      city ? countryName(city.country, "ru") : "",
      city ? countryName(city.country, "en") : "",
    ];
  });
  const languages = p.languages.flatMap((l) => [l, languageLabel(l, "en"), languageLabel(l, "ar")]);
  return normalizeSearch(
    [p.name, String(p.age), p.shortIntro, ...p.interests, ...cities, ...languages].join(" "),
  );
}

/** Words a guest types around the real criteria ("25 лет", "from Dubai"): ignored. */
const SEARCH_FILLERS = new Set([
  "лет",
  "год",
  "года",
  "и",
  "в",
  "во",
  "из",
  "с",
  "со",
  "на",
  "для",
  "years",
  "year",
  "yo",
  "old",
  "and",
  "in",
  "from",
  "with",
  "the",
]);

// The same keys on the Russian and the Latin keyboard ("vjcrdf" = "москва").
const EN_KEYS = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const RU_KEYS = "йцукенгшщзхъфывапролджэячсмитьбюё";

/**
 * The query retyped in the other keyboard layout, when it was plainly typed
 * in the wrong one (only Latin keys or only Cyrillic letters); null otherwise.
 */
export function swapKeyboardLayout(query: string): string | null {
  const q = query.toLowerCase();
  const letters = q.replace(/[\s\d-]/g, "");
  if (!letters) return null;
  const from = [...letters].every((ch) => EN_KEYS.includes(ch))
    ? EN_KEYS
    : [...letters].every((ch) => RU_KEYS.includes(ch))
      ? RU_KEYS
      : null;
  if (!from) return null;
  const to = from === EN_KEYS ? RU_KEYS : EN_KEYS;
  const out = [...q].map((ch) => {
    const i = from.indexOf(ch);
    return i < 0 ? ch : to[i];
  });
  const swapped = out.join("").trim();
  return swapped && swapped !== q.trim() ? swapped : null;
}

/**
 * Free-text search: every word must match somewhere in the name, city,
 * languages, interests or intro ("Дубай английский" = both at once).
 */
export function matchesSearch(p: ProfileRow, query: string): boolean {
  const words = normalizeSearch(query)
    .split(" ")
    .filter((w) => w && !SEARCH_FILLERS.has(w));
  if (!words.length) return true;
  const text = searchText(p);
  return words.every((w) => text.includes(searchStem(w)));
}

/** Pure, client-side filtering over a supplied list. */
export function filterProfiles(list: ProfileRow[], opts: ProfileFilter = {}): ProfileRow[] {
  // Keep unpublished rows out even if a stale cache or a non-catalogue caller
  // hands them to the client. Rows without status are legacy/public fixtures.
  let out = list.filter((profile) => profile.status !== "draft");
  if (opts.city && opts.city !== "all") out = out.filter((p) => profileMatchesCity(p, opts.city!));
  if (opts.citySlugs?.length)
    out = out.filter((p) => opts.citySlugs!.some((slug) => profileMatchesCity(p, slug)));
  if (opts.age) out = out.filter((p) => p.age >= opts.age!.min && p.age <= opts.age!.max);
  if (opts.height)
    out = out.filter(
      (p) => !!p.heightCm && p.heightCm >= opts.height!.min && p.heightCm <= opts.height!.max,
    );
  if (opts.availability && opts.availability !== "all")
    out = out.filter((p) => p.availability === opts.availability);
  if (opts.travel) out = out.filter((p) => p.travelAvailable);
  if (opts.requestedDay && isDayKey(opts.requestedDay) && opts.busyDaysByProfile)
    out = out.filter((p) =>
      profileAvailableOnDay(p.id, opts.requestedDay!, opts.busyDaysByProfile!),
    );
  if (opts.featuredOnly) out = out.filter((p) => p.top || p.featured);
  if (opts.language && opts.language !== "all")
    out = out.filter((p) => p.languages.includes(opts.language!));
  if (opts.languages?.length)
    out = out.filter((p) => opts.languages!.some((language) => p.languages.includes(language)));
  if (opts.search?.trim()) out = out.filter((p) => matchesSearch(p, opts.search!));
  // Stable sort: the server order (newest raise first) is kept within each group.
  out.sort((a, b) => Number(b.top) - Number(a.top) || Number(b.featured) - Number(a.featured));
  if (opts.limit !== undefined) out = out.slice(0, Math.max(0, opts.limit));
  return out;
}

export const getProfile = (list: ProfileRow[], id: string): ProfileRow | undefined =>
  list.find((p) => p.id === id);

export const countByCity = (list: ProfileRow[], slug: string): number =>
  list.filter((p) => profileMatchesCity(p, slug)).length;

/** Profiles marked as open to travel, based outside the given city. */
export const travelReadyFrom = (list: ProfileRow[], excludeCitySlug: string): ProfileRow[] =>
  list.filter((p) => p.travelAvailable && !profileMatchesCity(p, excludeCitySlug));

/**
 * "Similar" profiles for a detail page: a weighted match across city, price
 * band, age, languages, interests, height and vibe (see ./recommend). Kept as a
 * thin wrapper so existing callers and the stable SSR/client order are unchanged.
 */
export function similarProfiles(list: ProfileRow[], profile: ProfileRow, limit = 4): ProfileRow[] {
  return similarTo(list, profile, limit);
}
