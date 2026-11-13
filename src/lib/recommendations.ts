import { CITIES, type Availability } from "./cities";
import { isDayKey, profileAvailableOnDay, type BusyDaysByProfile } from "./calendar";
import { profileCitySlugs } from "./profile-locations";
import type { ProfileRow } from "./profiles";
import { profileAffinity } from "./recommend";
import type { ProfileQualitySignal } from "./product-signals";

/** The small, explainable set of signals used by the personal catalogue. */
export type RecommendationReason =
  | "city"
  | "nearby"
  | "history"
  | "language"
  | "saved"
  | "taste"
  | "preference"
  | "availability"
  | "travel"
  | "quality"
  | "catalogue";

export type RecommendationRequest = {
  profileName?: string | null;
  city?: string | null;
  language?: string | null;
};

export type RecommendationContext = {
  city?: string | null;
  cities?: string[];
  locale?: string | null;
  about?: string | null;
  favoriteProfiles?: ProfileRow[];
  /** Profiles the guest recently opened (private, device-only), newest first. */
  viewedProfiles?: ProfileRow[];
  history?: RecommendationRequest[];
  requestedDay?: string | null;
  busyDaysByProfile?: BusyDaysByProfile;
  /** Optional server-produced public quality signals. Missing means no boost. */
  qualitySignals?: Readonly<Record<string, ProfileQualitySignal>>;
};

export type RankedProfile = {
  profile: ProfileRow;
  score: number;
  reasons: RecommendationReason[];
  /** One short, cautious explanation suitable for the card UI. */
  explanation: string;
};

const LOCALE_LANGUAGE: Record<string, string> = {
  ru: "Русский",
  en: "Английский",
  ar: "Арабский",
};

const normalize = (value: string | null | undefined): string =>
  (value ?? "").normalize("NFKC").toLocaleLowerCase().replace(/[ё]/g, "е").trim();

const words = (value: string | null | undefined): string[] =>
  normalize(value)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3);

function citySlug(value: string | null | undefined): string | null {
  const needle = normalize(value);
  if (!needle) return null;
  return (
    CITIES.find((city) =>
      [city.slug, city.ru, city.en, city.ar].some((label) => normalize(label) === needle),
    )?.slug ?? null
  );
}

function availabilityScore(value: Availability): number {
  return value === "available" ? 8 : value === "limited" ? 3 : -10;
}

function addReason(reasons: RecommendationReason[], reason: RecommendationReason) {
  if (!reasons.includes(reason)) reasons.push(reason);
}

const NEARBY_CITY_GROUPS: Record<string, readonly string[]> = {
  dubai: ["abu-dhabi"],
  "abu-dhabi": ["dubai"],
};

const REASON_COPY: Record<RecommendationReason, Record<string, string>> = {
  city: {
    ru: "Подходит по выбранному городу",
    en: "Matches your selected city",
    ar: "تناسب مدينتك المختارة",
  },
  nearby: {
    ru: "Рядом с выбранным городом",
    en: "Near your selected city",
    ar: "بالقرب من مدينتك المختارة",
  },
  history: {
    ru: "Связано с вашим прошлым запросом",
    en: "Related to a past request",
    ar: "مرتبطة بطلب سابق",
  },
  language: {
    ru: "Совпадает предпочитаемый язык",
    en: "Matches a preferred language",
    ar: "تطابق لغة مفضلة",
  },
  saved: {
    ru: "Похоже на сохранённые анкеты",
    en: "Similar to saved profiles",
    ar: "تشبه الملفات المحفوظة",
  },
  taste: {
    ru: "В вашем вкусе — по анкетам, что вы смотрели",
    en: "In your taste — from profiles you viewed",
    ar: "يناسب ذوقك — بحسب الملفات التي شاهدتها",
  },
  preference: {
    ru: "Совпадают указанные интересы",
    en: "Matches your stated interests",
    ar: "تطابق اهتماماتك",
  },
  availability: {
    ru: "По текущему статусу анкеты",
    en: "Based on the profile's current status",
    ar: "حسب الحالة الحالية للملف",
  },
  travel: {
    ru: "Готова к поездке — детали уточнит консьерж",
    en: "Open to travel — the concierge confirms details",
    ar: "متاحة للسفر — يؤكد الكونسيرج التفاصيل",
  },
  quality: {
    ru: "По проверяемым сигналам качества профиля",
    en: "Based on reviewable profile quality signals",
    ar: "حسب مؤشرات جودة الملف القابلة للمراجعة",
  },
  catalogue: { ru: "В порядке каталога", en: "Catalogue order", ar: "حسب ترتيب الكتالوج" },
};

export function recommendationReasonText(reason: RecommendationReason, locale = "ru"): string {
  return REASON_COPY[reason][locale] ?? REASON_COPY[reason].en;
}

/**
 * Rank an already visible list of profiles. The function is deliberately
 * deterministic: no model, network call, hidden/private data or random tie
 * breaker is involved. The original list order wins every tie.
 */
export function rankProfiles(
  profiles: ProfileRow[],
  context: RecommendationContext = {},
): RankedProfile[] {
  const preferredCities = [
    ...(context.cities ?? []),
    ...(context.city ? [context.city] : []),
  ].flatMap((city) => {
    const slug = citySlug(city);
    return slug ? [slug] : [];
  });
  const uniquePreferredCities = [...new Set(preferredCities)];
  const nearbyCities = new Set(
    uniquePreferredCities.flatMap((city) => NEARBY_CITY_GROUPS[city] ?? []),
  );
  const history = context.history ?? [];
  const cityCounts = new Map<string, number>();
  const languageCounts = new Map<string, number>();
  const requestedNames = new Set<string>();

  for (const request of history) {
    const requestCity = citySlug(request.city);
    if (requestCity) cityCounts.set(requestCity, (cityCounts.get(requestCity) ?? 0) + 1);
    const requestLanguage = normalize(request.language);
    if (requestLanguage) {
      languageCounts.set(requestLanguage, (languageCounts.get(requestLanguage) ?? 0) + 1);
    }
    const requestName = normalize(request.profileName);
    if (requestName) requestedNames.add(requestName);
  }

  const localeLanguage = normalize(LOCALE_LANGUAGE[normalize(context.locale)]);
  if (localeLanguage)
    languageCounts.set(localeLanguage, (languageCounts.get(localeLanguage) ?? 0) + 1);

  const viewed = (context.viewedProfiles ?? []).filter((profile) => profile.status !== "draft");
  const saved = context.favoriteProfiles ?? [];
  const savedCities = new Set(saved.flatMap((profile) => profileCitySlugs(profile)));
  const savedLanguages = new Set(saved.flatMap((profile) => profile.languages.map(normalize)));
  const savedInterests = new Set(saved.flatMap((profile) => profile.interests.flatMap(words)));
  const preferenceWords = new Set(words(context.about));

  return profiles
    .filter((profile) => profile.status !== "draft")
    .map((profile, index): RankedProfile & { index: number } => {
      let score = availabilityScore(profile.availability);
      const reasons: RecommendationReason[] = [];

      const quality = context.qualitySignals?.[profile.id];
      if (quality) {
        score += quality.routingBoost;
        if (quality.routingBoost > 0) addReason(reasons, "quality");
      }

      const profileCities = profileCitySlugs(profile);
      if (uniquePreferredCities.some((city) => profileCities.includes(city))) {
        score += 28;
        addReason(reasons, "city");
      } else if (profileCities.some((city) => nearbyCities.has(city))) {
        score += 12;
        addReason(reasons, "nearby");
      }

      const previousCityRequests = profileCities.reduce(
        (total, city) => total + (cityCounts.get(city) ?? 0),
        0,
      );
      if (previousCityRequests > 0) {
        score += Math.min(18, previousCityRequests * 6);
        addReason(reasons, "history");
      }

      if (requestedNames.has(normalize(profile.name))) {
        score += 24;
        addReason(reasons, "history");
      }

      const matchingLanguages = profile.languages.filter((language) =>
        languageCounts.has(normalize(language)),
      );
      if (matchingLanguages.length > 0) {
        score += Math.min(18, matchingLanguages.length * 8);
        addReason(reasons, "language");
      }

      const sharedSavedLanguages = profile.languages.filter((language) =>
        savedLanguages.has(normalize(language)),
      ).length;
      const sharedSavedInterests = profile.interests.filter((interest) =>
        savedInterests.has(normalize(interest)),
      ).length;
      if (profileCities.some((city) => savedCities.has(city))) {
        score += 6;
        addReason(reasons, "saved");
      }
      if (sharedSavedLanguages || sharedSavedInterests) {
        score += Math.min(18, sharedSavedLanguages * 4 + sharedSavedInterests * 5);
        addReason(reasons, "saved");
      }

      const sharedPreferences = profile.interests.filter((interest) => {
        const interestWords = words(interest);
        return interestWords.some((word) => preferenceWords.has(word));
      }).length;
      if (sharedPreferences > 0) {
        score += Math.min(12, sharedPreferences * 4);
        addReason(reasons, "preference");
      }

      // Holistic taste: how close this profile is to the ones the guest just
      // opened (city, price, age, languages, interests, height, vibe together).
      if (viewed.length) {
        let taste = 0;
        for (const seed of viewed) {
          if (seed.id === profile.id) continue;
          const a = profileAffinity(seed, profile);
          if (a > taste) taste = a;
        }
        if (taste >= 0.58) {
          score += Math.round(14 * taste);
          addReason(reasons, "taste");
        }
      }

      if (profile.availability !== "unavailable") addReason(reasons, "availability");

      const requestedDay = context.requestedDay;
      const validRequestedDay = requestedDay && isDayKey(requestedDay) ? requestedDay : null;
      const hasValidRequestedDay = validRequestedDay !== null;
      const calendarBusy =
        hasValidRequestedDay &&
        !!context.busyDaysByProfile &&
        !profileAvailableOnDay(profile.id, validRequestedDay, context.busyDaysByProfile);
      if (calendarBusy) {
        score -= 100;
        addReason(reasons, "availability");
      }

      if (
        uniquePreferredCities.length > 0 &&
        !uniquePreferredCities.some((city) => profileCities.includes(city)) &&
        profile.travelAvailable
      ) {
        score += 3;
        addReason(reasons, "travel");
      }

      if (!reasons.length) addReason(reasons, "catalogue");
      const travelFallback =
        reasons.includes("travel") && !reasons.includes("city") && !reasons.includes("nearby");
      // When a date was requested but no calendar data confirms it, explain
      // the result conservatively as a current-status check. Likewise, a
      // travel match should not be presented as a city match.
      const primaryReason = calendarBusy
        ? "availability"
        : hasValidRequestedDay || travelFallback
          ? hasValidRequestedDay
            ? "availability"
            : "travel"
          : (reasons[0] ?? "catalogue");
      const explanation = calendarBusy
        ? context.locale === "ru"
          ? "Календарь отмечает занятость на выбранную дату"
          : context.locale === "ar"
            ? "التقويم يشير إلى عدم التوفر في التاريخ المختار"
            : "The calendar marks the selected date as busy"
        : recommendationReasonText(primaryReason, context.locale ?? "ru");

      return { profile, score, reasons, explanation, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ profile, score, reasons, explanation }) => ({
      profile,
      score,
      reasons,
      explanation,
    }));
}

/** Whether the UI has enough first-party signals to call a result personal. */
export function hasRecommendationSignals(context: RecommendationContext): boolean {
  return Boolean(
    context.city?.trim() ||
    context.cities?.some((city) => city.trim()) ||
    context.about?.trim() ||
    context.favoriteProfiles?.length ||
    context.viewedProfiles?.length ||
    context.history?.some((request) => request.city || request.language || request.profileName),
  );
}
