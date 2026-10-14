import { complianceFor } from "./compliance";
import { lastVideoChecks } from "./video-check";
import { uniquePhotoFlags } from "./photo-hash";
import type { ProfileChecks } from "@/lib/profiles";

/**
 * What a guest sees under "profile checks": the latest approved video check,
 * whether a manager confirmed the age by a document, and whether the photos
 * passed the uniqueness check. Extras: a failing table shows no checks rather
 * than breaking the catalogue.
 */
export async function loadProfileChecks(ids: string[]): Promise<Map<string, ProfileChecks>> {
  const out = new Map<string, ProfileChecks>();
  if (!ids.length) return out;
  const [video, compliance, unique] = await Promise.all([
    lastVideoChecks(ids).catch((e) => {
      console.error("[checks] video checks failed:", e);
      return new Map<string, string>();
    }),
    complianceFor(ids).catch((e) => {
      console.error("[checks] compliance failed:", e);
      return new Map();
    }),
    uniquePhotoFlags().catch((e) => {
      console.error("[checks] photo uniqueness failed:", e);
      return new Map<string, boolean>();
    }),
  ]);
  for (const id of ids) {
    const videoAt = video.get(id) ?? null;
    const age = !!compliance.get(id)?.ageCheckedAt;
    const photosUnique = unique.get(id) === true;
    if (videoAt || age || photosUnique) out.set(id, { videoAt, age, photosUnique });
  }
  return out;
}
