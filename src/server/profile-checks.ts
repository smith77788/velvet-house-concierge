import { complianceFor } from "./compliance";
import { lastVideoChecks } from "./video-check";
import { photoTrustFor } from "./photo-trust-status";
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
    photoTrustFor(ids).catch((e) => {
      console.error("[checks] photo uniqueness failed:", e);
      return new Map();
    }),
  ]);
  for (const id of ids) {
    const videoAt = video.get(id) ?? null;
    const age = !!compliance.get(id)?.ageCheckedAt;
    const photoTrust = unique.get(id);
    const photosUnique = photoTrust?.status === "clear";
    if (videoAt || age || photosUnique) {
      out.set(id, {
        videoAt,
        age,
        photosUnique,
        photosCheckedAt: photosUnique ? photoTrust.checkedAt : null,
      });
    }
  }
  return out;
}
