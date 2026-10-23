import { photoSrc } from "./image";
import { filterProfiles, isPlaceholderProfile, type ProfileRow } from "./profiles";

// Link-preview picture for a city page: a real public profile photo from that
// city instead of the generic brand card, so a shared city link shows who is
// there. Only published open-catalogue profiles with a photo qualify (never
// closed-catalogue or demo ones); "Top" and featured come first. Undefined when
// none fits, and the page keeps the brand card.
export function cityShareImage(
  catalog: ProfileRow[] | undefined,
  citySlug: string,
): string | undefined {
  if (!catalog?.length) return undefined;
  const pick = filterProfiles(catalog, { city: citySlug })
    .filter((p) => p.heroImageUrl && !p.closed && !isPlaceholderProfile(p.id))
    .sort((a, b) => Number(b.top) - Number(a.top) || Number(b.featured) - Number(a.featured))[0];
  return pick?.heroImageUrl ? photoSrc(pick.heroImageUrl, 960) : undefined;
}
