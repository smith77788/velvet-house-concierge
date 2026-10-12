/** A profile is stored once and may be listed in several known cities. */
export type ProfileLocation = {
  citySlug: string;
  primary: boolean;
  order: number;
};

export type ProfileLocationInput = {
  citySlug: string;
  primary?: boolean;
  order?: number;
};

/**
 * Normalise location input at the boundary: no duplicate cities, exactly one
 * primary city, and stable ordering. An empty/legacy payload falls back to the
 * old profiles.city_slug value.
 */
export function normalizeProfileLocations(
  input: ProfileLocationInput[] | null | undefined,
  fallbackCitySlug: string,
): ProfileLocation[] {
  const source = input?.length ? input : fallbackCitySlug ? [{ citySlug: fallbackCitySlug }] : [];
  const seen = new Set<string>();
  const unique = source.filter((location) => {
    const city = location.citySlug.trim();
    if (!city || seen.has(city)) return false;
    seen.add(city);
    return true;
  });
  const primaryIndex = Math.max(
    0,
    unique.findIndex((location) => location.primary === true),
  );
  return unique
    .map((location, index) => ({
      citySlug: location.citySlug.trim(),
      primary: index === primaryIndex,
      order: Number.isFinite(location.order) ? Math.max(0, location.order ?? index) : index,
    }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.order - b.order);
}

export function profileCitySlugs(profile: {
  citySlug: string;
  locations?: Array<Pick<ProfileLocation, "citySlug">>;
}): string[] {
  const locations = profile.locations?.map((location) => location.citySlug).filter(Boolean) ?? [];
  return [...new Set(locations.length ? locations : [profile.citySlug].filter(Boolean))];
}

export function profileMatchesCity(
  profile: { citySlug: string; locations?: Array<Pick<ProfileLocation, "citySlug">> },
  citySlug: string,
): boolean {
  return profileCitySlugs(profile).includes(citySlug);
}
