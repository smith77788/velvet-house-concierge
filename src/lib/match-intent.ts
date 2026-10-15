// "Match in 30 seconds": a guest answers three taps (city, when, language) and
// lands in the catalogue with those filters already set. The answers live only
// in the catalogue URL; nothing is stored or sent.

import { addDays } from "./calendar";
import { filterProfiles, type ProfileRow } from "./profiles";

export type When = "any" | "today" | "tomorrow" | "weekend";
export type MatchIntent = { city: string; when: When; language: string };
export type MatchSearch = { city?: string; date?: string; speaks?: string; travel?: true };

/** Day of week of a YYYY-MM-DD key: 0 Sunday … 6 Saturday. */
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** The day a "when" answer points at, or undefined for "any". Weekend: the nearest Saturday (or today on a weekend). */
export function whenToDay(when: When, today: string): string | undefined {
  if (when === "today") return today;
  if (when === "tomorrow") return addDays(today, 1);
  if (when === "weekend") {
    const wd = weekday(today);
    return wd === 6 || wd === 0 ? today : addDays(today, 6 - wd);
  }
  return undefined;
}

/** Catalogue search params for an answered intent ("all" means no filter). */
export function intentToSearch(intent: MatchIntent, today: string): MatchSearch {
  const out: MatchSearch = {};
  if (intent.city !== "all") out.city = intent.city;
  const date = whenToDay(intent.when, today);
  if (date) out.date = date;
  if (intent.language !== "all") out.speaks = intent.language;
  return out;
}

/**
 * Profiles that fit the city and language right now (the date is checked by
 * the catalogue against the calendar). `travel` counts those from other
 * cities who travel, offered when the city itself has nobody.
 */
export function countMatches(
  profiles: ProfileRow[],
  intent: Pick<MatchIntent, "city" | "language">,
): { here: number; travel: number } {
  const base = filterProfiles(profiles, { language: intent.language }).filter(
    (p) => p.availability !== "unavailable",
  );
  const here = filterProfiles(base, { city: intent.city }).length;
  const travel =
    intent.city === "all"
      ? 0
      : base.filter((p) => p.travelAvailable && !filterProfiles([p], { city: intent.city }).length)
          .length;
  return { here, travel };
}
