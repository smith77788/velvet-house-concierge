import { CITIES, type Availability } from "./cities";
import { profileCitySlugs } from "./profile-locations";
import type { ProfileRow } from "./profiles";

/** The small, explainable set of signals used by the personal catalogue. */
export type RecommendationReason =
  "city" | "history" | "language" | "saved" | "preference" | "availability" | "travel";

export type RecommendationRequest = {
  profileName?: string | null;
  city?: string | null;
  language?: string | null;
};

export type RecommendationContext = {
  city?: string | null;
  locale?: string | null;
  about?: string | null;
  favoriteProfiles?: ProfileRow[];
  history?: RecommendationRequest[];
};

export type RankedProfile = {
  profile: ProfileRow;
  score: number;
  reasons: RecommendationReason[];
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

/**
 * Rank an already visible list of profiles. The function is deliberately
 * deterministic: no model, network call, hidden/private data or random tie
 * breaker is involved. The original list order wins every tie.
 */
export function rankProfiles(
  profiles: ProfileRow[],
  context: RecommendationContext = {},
): RankedProfile[] {
  const preferredCity = citySlug(context.city);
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

  const saved = context.favoriteProfiles ?? [];
  const savedCities = new Set(saved.flatMap((profile) => profileCitySlugs(profile)));
  const savedLanguages = new Set(saved.flatMap((profile) => profile.languages.map(normalize)));
  const savedInterests = new Set(saved.flatMap((profile) => profile.interests.flatMap(words)));
  const preferenceWords = new Set(words(context.about));

  return profiles
    .map((profile, index): RankedProfile & { index: number } => {
      let score = availabilityScore(profile.availability);
      const reasons: RecommendationReason[] = [];

      const profileCities = profileCitySlugs(profile);
      if (preferredCity && profileCities.includes(preferredCity)) {
        score += 28;
        addReason(reasons, "city");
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

      if (profile.availability !== "unavailable") addReason(reasons, "availability");

      if (preferredCity && !profileCities.includes(preferredCity) && profile.travelAvailable) {
        score += 3;
        addReason(reasons, "travel");
      }

      return { profile, score, reasons, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ profile, score, reasons }) => ({ profile, score, reasons }));
}

/** Whether the UI has enough first-party signals to call a result personal. */
export function hasRecommendationSignals(context: RecommendationContext): boolean {
  return Boolean(
    context.city?.trim() ||
    context.about?.trim() ||
    context.favoriteProfiles?.length ||
    context.history?.some((request) => request.city || request.language || request.profileName),
  );
}
