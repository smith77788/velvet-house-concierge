import { applyGeography, EMPTY_GEOGRAPHY, type GeographyExtra } from "@/lib/cities";
import { parseGeography } from "@/lib/geography";
import { dbAvailable, ensureSchema, getSettings, setSetting, sql } from "./db";
import { noteJob } from "./job-health";
import { onBroadcast } from "./cluster-ipc";

// Countries and cities the owner added in the admin panel. One settings row
// (JSON), merged into CITIES/COUNTRIES of this process on every read.
export const GEOGRAPHY_KEY = "geo.extra";

/** Read the owner's geography (settings are cached briefly) and apply it. */
export async function loadGeography(): Promise<GeographyExtra> {
  if (!dbAvailable()) return EMPTY_GEOGRAPHY;
  const extra = parseGeography((await getSettings())[GEOGRAPHY_KEY]);
  applyGeography(extra);
  return extra;
}

// Another server process saved new settings (maybe the owner's cities): the
// bot and pages of this one pick them up now, not at the next minute's sync.
onBroadcast("settings-changed", () => {
  if (dbAvailable()) void loadGeography().catch(() => {});
});

export async function saveGeography(extra: GeographyExtra): Promise<void> {
  await setSetting(GEOGRAPHY_KEY, JSON.stringify(extra));
  applyGeography(extra);
}

/** How many profiles list each city (primary or extra), for safe deletion. */
export async function profilesPerCity(): Promise<Record<string, number>> {
  if (!dbAvailable()) return {};
  await ensureSchema();
  const rows = await sql()<{ city_slug: string; n: number }[]>`
    SELECT city_slug, COUNT(DISTINCT profile_id)::int AS n FROM (
      SELECT id AS profile_id, city_slug FROM profiles
      UNION ALL
      SELECT profile_id, city_slug FROM profile_locations
    ) x
    GROUP BY city_slug`;
  return Object.fromEntries(rows.map((r) => [r.city_slug, r.n]));
}

/** Published, open-catalogue profiles per city: what a guest actually sees there. */
export async function liveProfilesPerCity(): Promise<Record<string, number>> {
  if (!dbAvailable()) return {};
  await ensureSchema();
  const rows = await sql()<{ city_slug: string; n: number }[]>`
    SELECT x.city_slug, COUNT(DISTINCT x.profile_id)::int AS n FROM (
      SELECT id AS profile_id, city_slug FROM profiles
      UNION ALL
      SELECT profile_id, city_slug FROM profile_locations
    ) x
    JOIN profiles p ON p.id = x.profile_id
    WHERE p.status = 'published' AND NOT p.private
    GROUP BY x.city_slug`;
  return Object.fromEntries(rows.map((r) => [r.city_slug, r.n]));
}

let timer: ReturnType<typeof setInterval> | null = null;

/**
 * Load at boot and keep fresh (the bot reads CITIES too; another instance may
 * edit). CITIES is per process, so every process reloads its own: under a
 * shared job lock an instance that lost the race kept stale cities, and one
 * that lost it at boot had none of the owner's cities at all.
 */
export function startGeographySync(): void {
  if (timer || !dbAvailable()) return;
  const load = () =>
    void loadGeography().then(
      () => noteJob("geography"),
      (e) => {
        noteJob("geography", e);
        console.error("[geo] load failed:", e);
      },
    );
  load();
  timer = setInterval(load, 60_000);
  timer.unref?.();
}
