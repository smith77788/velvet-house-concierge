import { dbAvailable, ensureSchema, sql } from "./db";
import { getTrustPassport } from "./trust-passport";
import { FRESH_DAYS } from "@/lib/freshness";
import {
  computeCityLiquidity,
  computeProfileQuality,
  type CityLiquiditySignal,
  type ProfileQualitySignal,
} from "@/lib/product-signals";

type CityProfileRow = { city_slug: string; published_profiles: number; available_profiles: number };
type CityLeadRow = { city: string | null; leads: number; completed: number; lost: number };

function requireDatabase(): void {
  if (!dbAvailable()) throw new Error("NO_DB");
}

/**
 * Aggregate city health for operations. The query returns counts only; no
 * guest, profile, contact, or payment identifiers leave this server boundary.
 */
export async function getCityLiquiditySignals(days = 30): Promise<CityLiquiditySignal[]> {
  requireDatabase();
  const safeDays = Math.min(90, Math.max(1, Math.trunc(days)));
  await ensureSchema();
  const s = sql();
  const [profiles, leads] = await Promise.all([
    s<CityProfileRow[]>`
      SELECT pl.city_slug,
        COUNT(DISTINCT p.id)::int AS published_profiles,
        COUNT(DISTINCT p.id) FILTER (WHERE p.availability = 'available')::int AS available_profiles
      FROM profile_locations pl
      JOIN profiles p ON p.id = pl.profile_id
      WHERE p.status = 'published' AND NOT p.private
        AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
        AND p.updated_at <= now()
      GROUP BY pl.city_slug
      ORDER BY pl.city_slug
    `,
    s<CityLeadRow[]>`
      SELECT LOWER(TRIM(city)) AS city, COUNT(*)::int AS leads,
        COUNT(*) FILTER (WHERE status = 'closed' AND outcome = 'done')::int AS completed,
        COUNT(*) FILTER (WHERE status = 'closed' AND outcome = 'lost')::int AS lost
      FROM leads
      WHERE created_at >= now() - make_interval(days => ${safeDays}::int)
      GROUP BY LOWER(TRIM(city))
    `,
  ]);
  const leadByCity = new Map(leads.map((row) => [row.city?.trim().toLocaleLowerCase() ?? "", row]));
  return profiles.map((row) => {
    const lead = leadByCity.get(row.city_slug.toLocaleLowerCase());
    return computeCityLiquidity({
      citySlug: row.city_slug,
      publishedProfiles: row.published_profiles,
      availableProfiles: row.available_profiles,
      leads: lead?.leads ?? 0,
      completedLeads: lead?.completed ?? 0,
      lostLeads: lead?.lost ?? 0,
    });
  });
}

type ProfileRow = {
  id: string;
  availability: "available" | "limited" | "unavailable";
  updated_at: Date | string;
};

/** Public, document-free quality signals for explicit recommendation calls. */
export async function getProfileQualitySignals(
  profileIds: readonly string[],
): Promise<Record<string, ProfileQualitySignal>> {
  requireDatabase();
  const ids = [...new Set(profileIds)].slice(0, 20);
  if (!ids.length) return {};
  await ensureSchema();
  const rows = await sql()<ProfileRow[]>`
    SELECT id, availability, updated_at
    FROM profiles
    WHERE id IN ${sql()(ids)} AND status = 'published' AND NOT private
      AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND updated_at <= now()
  `;
  const output: Record<string, ProfileQualitySignal> = {};
  // This is an explicit opt-in enrichment call, not part of the catalogue's
  // hot path. Keep it bounded so a slow trust source cannot freeze browsing.
  for (const row of rows) {
    const passport = await getTrustPassport(row.id);
    const check = (kind: string) =>
      passport.checks.find((item) => item.kind === kind)?.status === "confirmed";
    output[row.id] = computeProfileQuality({
      trustStatus:
        passport.status === "verified"
          ? "verified"
          : passport.status === "pending"
            ? "pending"
            : "unverified",
      ageConfirmed: check("adult_status"),
      consentConfirmed: check("publication_consent"),
      photosUnique:
        passport.checks.find((item) => item.kind === "photo_uniqueness")?.status === "confirmed",
      videoFresh: check("video_presence"),
      updatedAt: new Date(row.updated_at).toISOString(),
      responseMinutes: null,
      availability: row.availability,
    });
  }
  return output;
}
