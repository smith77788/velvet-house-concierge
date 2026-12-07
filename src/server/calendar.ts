import { dbAvailable, ensureSchema, sql } from "./db";
import { addDays, CALENDAR_HORIZON_DAYS, inHorizon, todayKey } from "@/lib/calendar";
import { FRESH_DAYS, isFreshProfile } from "@/lib/freshness";
import { canView, getAccess, type AccessGrant } from "./club";

// Availability calendar: the days a model is booked. Only the fact "busy" is
// stored, never who booked or why, so the calendar reveals nothing about
// guests. Guests see free and busy days on the profile; managers mark them in
// the admin panel.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let _ready: Promise<void> | null = null;

export type CalendarViewer = { userId: number; admin?: boolean };

export type CalendarProfile = {
  status: string;
  private: boolean;
  city_slug: string;
  city_slugs?: string[];
  /** Present on database rows; omitted by pure policy fixtures for compatibility. */
  updated_at?: string | null;
};

/** Pure policy used by the database boundary and easy to regression-test. */
export function canViewCalendarForProfile(
  profile: CalendarProfile,
  viewer: CalendarViewer | undefined,
  grants: AccessGrant[] = [],
): boolean {
  if (profile.status !== "published") return false;
  if (profile.updated_at !== undefined && !isFreshProfile(profile.updated_at)) return false;
  if (!profile.private) return true;
  if (!viewer) return false;
  return !!viewer.admin || canView(grants, profile.city_slugs ?? [profile.city_slug]);
}

/**
 * Closed profiles may have a calendar too, but it is private catalogue data.
 * Keep the authorization check next to the query so every caller gets the
 * same fail-closed behaviour instead of relying on the UI to hide the days.
 */
export async function canReadProfileCalendar(
  profileId: string,
  viewer?: CalendarViewer,
): Promise<boolean> {
  if (!dbAvailable() || !UUID_RE.test(profileId)) return false;
  await ensureSchema();
  const [profile] = await sql()<CalendarProfile[]>`
    SELECT p.status, p.private, p.city_slug, p.updated_at,
      COALESCE(
        array_agg(pl.city_slug) FILTER (WHERE pl.city_slug IS NOT NULL),
        ARRAY[p.city_slug]
      ) AS city_slugs
    FROM profiles p
    LEFT JOIN profile_locations pl ON pl.profile_id = p.id
    WHERE p.id = ${profileId}
    GROUP BY p.id
    LIMIT 1`;
  if (!profile) return false;
  if (!profile.private || viewer?.admin) return canViewCalendarForProfile(profile, viewer);
  if (!viewer) return false;
  const grants: AccessGrant[] = await getAccess(viewer.userId);
  return canViewCalendarForProfile(profile, viewer, grants);
}

export function ensureCalendarSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS profile_busy_days (
        profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        day DATE NOT NULL,
        PRIMARY KEY (profile_id, day)
      )
    `;
    // When a manager last looked at (changed or confirmed) a profile's calendar.
    await sql()`
      CREATE TABLE IF NOT EXISTS profile_calendar_checks (
        profile_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
        checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/**
 * Busy days of a profile from today to the end of the horizon, sorted.
 * `publishedOnly` hides drafts from the public calendar.
 */
export async function getBusyDays(
  profileId: string,
  publishedOnly = true,
  viewer?: CalendarViewer,
): Promise<string[]> {
  if (!dbAvailable() || !UUID_RE.test(profileId)) return [];
  await ensureCalendarSchema();
  if (publishedOnly && !(await canReadProfileCalendar(profileId, viewer))) return [];
  const today = todayKey();
  const rows = await sql()<{ day: string }[]>`
    SELECT to_char(b.day, 'YYYY-MM-DD') AS day
    FROM profile_busy_days b JOIN profiles p ON p.id = b.profile_id
    WHERE b.profile_id = ${profileId}
      AND (${!publishedOnly} OR p.status = 'published')
      AND b.day >= ${today}::date AND b.day < ${addDays(today, CALENDAR_HORIZON_DAYS)}::date
    ORDER BY b.day`;
  return rows.map((r) => r.day);
}

/** Mark days busy or free. Days outside [today, horizon) are ignored. */
export async function setBusyDays(
  profileId: string,
  busy: string[],
  free: string[],
): Promise<void> {
  if (!dbAvailable()) throw new Error("База данных не подключена");
  if (!UUID_RE.test(profileId)) throw new Error("Неизвестная анкета");
  await ensureCalendarSchema();
  const today = todayKey();
  const add = [...new Set(busy)].filter((d) => inHorizon(d, today));
  const remove = [...new Set(free)].filter((d) => inHorizon(d, today));
  const s = sql();
  // Any save counts as "the calendar was checked", even one with no changes.
  await s`
    INSERT INTO profile_calendar_checks (profile_id) VALUES (${profileId})
    ON CONFLICT (profile_id) DO UPDATE SET checked_at = now()`;
  if (add.length)
    await s`
      INSERT INTO profile_busy_days (profile_id, day)
      SELECT ${profileId}::uuid, d::date FROM unnest(${add}::text[]) AS d
      ON CONFLICT DO NOTHING`;
  if (remove.length) {
    const released = await s<{ day: string }[]>`
      DELETE FROM profile_busy_days
      WHERE profile_id = ${profileId} AND day = ANY(${remove}::date[])
      RETURNING to_char(day, 'YYYY-MM-DD') AS day`;
    if (released.length) {
      const { notifyAvailabilityWatchers } = await import("./watchlists");
      void notifyAvailabilityWatchers(
        profileId,
        released.map((row) => row.day),
      ).catch((error) => console.error("[calendar] watcher notification failed:", error));
    }
  }
}

/** Past days carry no information; the daily retention sweep drops them. */
export async function purgePastBusyDays(): Promise<void> {
  if (!dbAvailable()) return;
  await ensureCalendarSchema();
  await sql()`DELETE FROM profile_busy_days WHERE day < ${todayKey()}::date`;
}

/**
 * Profiles booked on one day, for the catalogue's "free on a date" filter.
 * Same visibility as the profile calendar: published profiles, and closed
 * ones only for admins or guests whose paid access covers them.
 */
export async function getBusyProfilesOn(day: string, viewer?: CalendarViewer): Promise<string[]> {
  if (!dbAvailable() || !inHorizon(day, todayKey())) return [];
  await ensureCalendarSchema();
  const rows = await sql()<(CalendarProfile & { id: string })[]>`
    SELECT p.id, p.status, p.private, p.city_slug, p.updated_at,
      COALESCE(
        array_agg(pl.city_slug) FILTER (WHERE pl.city_slug IS NOT NULL),
        ARRAY[p.city_slug]
      ) AS city_slugs
    FROM profile_busy_days b
    JOIN profiles p ON p.id = b.profile_id
    LEFT JOIN profile_locations pl ON pl.profile_id = p.id
    WHERE b.day = ${day}::date AND p.status = 'published'
    GROUP BY p.id`;
  const grants: AccessGrant[] =
    viewer && !viewer.admin && rows.some((r) => r.private) ? await getAccess(viewer.userId) : [];
  return rows.filter((r) => canViewCalendarForProfile(r, viewer, grants)).map((r) => r.id);
}

export type DateDemandRow = {
  day: string;
  /** Requests that named this date. */
  requests: number;
  /** Public profiles marked busy that day. */
  busy: number;
};

/**
 * Upcoming days with what guests ask for and how booked the catalogue is,
 * so managers can line up more profiles where demand outruns availability.
 */
export async function getDateDemand(
  days = 14,
): Promise<{ profiles: number; rows: DateDemandRow[] }> {
  const today = todayKey();
  const keys = Array.from({ length: days }, (_, i) => addDays(today, i));
  if (!dbAvailable())
    return { profiles: 0, rows: keys.map((day) => ({ day, requests: 0, busy: 0 })) };
  await ensureCalendarSchema();
  const s = sql();
  const end = addDays(today, days);
  const [leads, busy, [count]] = await Promise.all([
    s<{ day: string; n: number }[]>`
      SELECT date AS day, count(*)::int AS n FROM leads
      WHERE date >= ${today} AND date < ${end}
      GROUP BY date`,
    s<{ day: string; n: number }[]>`
      SELECT to_char(b.day, 'YYYY-MM-DD') AS day, count(*)::int AS n
      FROM profile_busy_days b JOIN profiles p ON p.id = b.profile_id
      WHERE p.status = 'published' AND NOT p.private
        AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
        AND p.updated_at <= now()
        AND b.day >= ${today}::date AND b.day < ${end}::date
      GROUP BY b.day`,
    s<{ n: number }[]>`
      SELECT count(*)::int AS n FROM profiles
      WHERE status = 'published' AND NOT private
        AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
        AND updated_at <= now()`,
  ]);
  const req = new Map(leads.map((r) => [r.day, r.n]));
  const bus = new Map(busy.map((r) => [r.day, r.n]));
  return {
    profiles: count?.n ?? 0,
    rows: keys.map((day) => ({ day, requests: req.get(day) ?? 0, busy: bus.get(day) ?? 0 })),
  };
}

/** When a manager last saved or confirmed this profile's calendar (ISO), or null. */
export async function getCalendarCheckedAt(profileId: string): Promise<string | null> {
  if (!dbAvailable() || !UUID_RE.test(profileId)) return null;
  await ensureCalendarSchema();
  const [row] = await sql()<{ at: Date }[]>`
    SELECT checked_at AS at FROM profile_calendar_checks WHERE profile_id = ${profileId}`;
  return row ? new Date(row.at).toISOString() : null;
}

/** A calendar nobody touched for this many days no longer tells guests the truth. */
export const CALENDAR_STALE_DAYS = 7;

export type StaleCalendar = { id: string; name: string; leads: number; checkedAt: string | null };

/**
 * Public profiles guests are asking about (requests in the last two weeks)
 * whose calendar no manager has checked for a week: "free" there is a guess.
 */
export async function getStaleCalendars(now = new Date(), limit = 8): Promise<StaleCalendar[]> {
  if (!dbAvailable()) return [];
  await ensureCalendarSchema();
  const rows = await sql()<{ id: string; name: string; leads: number; at: Date | null }[]>`
    SELECT p.id, p.name, count(l.id)::int AS leads, c.checked_at AS at
    FROM profiles p
    JOIN leads l ON l.profile_id = p.id
      AND l.created_at > ${now}::timestamptz - interval '14 days'
    LEFT JOIN profile_calendar_checks c ON c.profile_id = p.id
    WHERE p.status = 'published'
      AND (c.checked_at IS NULL
        OR c.checked_at < ${now}::timestamptz - make_interval(days => ${CALENDAR_STALE_DAYS}::int))
    GROUP BY p.id, p.name, c.checked_at
    ORDER BY count(l.id) DESC, p.name
    LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    leads: r.leads,
    checkedAt: r.at ? new Date(r.at).toISOString() : null,
  }));
}
