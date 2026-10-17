// "Match in 30 seconds": a guest answers four short questions (city, date,
// budget and required services). City/date can be applied to the catalogue;
// budget/services travel with a concierge request when the guest asks for a
// personal selection.

import { filterProfiles, type ProfileRow } from "./profiles";

export type MatchIntent = {
  city: string;
  date: string;
  budget: string;
  services: string[];
  legs?: Array<{ city: string; date: string }>;
};
export type MatchSearch = { city?: string; date?: string; travel?: true };

/** Catalogue search params for an answered intent ("all" means no filter). */
export function intentToSearch(intent: MatchIntent): MatchSearch {
  const out: MatchSearch = {};
  if (intent.city !== "all") out.city = intent.city;
  if (intent.date) out.date = intent.date;
  return out;
}

/** Profiles that fit the requested city right now; date is checked in the catalogue. */
export function countMatches(
  profiles: ProfileRow[],
  intent: Pick<MatchIntent, "city">,
): {
  here: number;
  travel: number;
} {
  const base = filterProfiles(profiles).filter((p) => p.availability !== "unavailable");
  const here = filterProfiles(base, { city: intent.city }).length;
  const travel =
    intent.city === "all"
      ? 0
      : base.filter((p) => p.travelAvailable && !filterProfiles([p], { city: intent.city }).length)
          .length;
  return { here, travel };
}
