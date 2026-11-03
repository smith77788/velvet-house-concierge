import { useMemo } from "react";
import { CITIES, type City } from "./cities";
import { profileMatchesCity } from "./profile-locations";
import type { ProfileRow } from "./profiles";
import { useCatalogWithClosed } from "./useClosedCatalog";

/**
 * The cities a guest is offered: only those with at least one profile, so a
 * tap never leads to an empty screen. A city in `keep` (already chosen, e.g.
 * from a shared link) always stays. With no profile anywhere yet (before the
 * launch, or while the catalogue fails to load) every city is offered, so a
 * request form is never left without a choice.
 */
export function liveCities(
  profiles: readonly ProfileRow[],
  keep: readonly (string | null | undefined)[] = [],
): City[] {
  const live = CITIES.filter((city) => profiles.some((p) => profileMatchesCity(p, city.slug)));
  if (live.length === 0) return [...CITIES];
  return CITIES.filter((city) => keep.includes(city.slug) || live.includes(city));
}

/** {@link liveCities} over the catalogue this guest can see (club profiles included). */
export function useLiveCities(...keep: (string | null | undefined)[]): City[] {
  const { profiles } = useCatalogWithClosed();
  const key = keep.join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => liveCities(profiles, keep), [profiles, key]);
}
