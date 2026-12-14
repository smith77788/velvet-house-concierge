import { profileMatchesCity } from "./profile-locations";
import type { ProfileRow } from "./profiles";

/**
 * A city page with nothing to show: the catalogue has loaded with at least one
 * profile, and none of them is in this city. Such a page is a dead end for a
 * guest from search, so it is kept out of the index and turned into a
 * "we'll match you" request screen. Same source and rule as the catalogue and
 * the city lists ({@link liveCities}). An empty or missing catalogue (before
 * launch, or while it fails to load) never marks a city empty.
 */
export function isEmptyCity(
  catalog: readonly Pick<ProfileRow, "citySlug" | "locations">[] | undefined,
  citySlug: string,
): boolean {
  if (!catalog?.length) return false;
  return !catalog.some((p) => profileMatchesCity(p, citySlug));
}
