import { dbAvailable, ensureSchema, sql } from "./db";
import { canView, getAccess, type AccessGrant } from "./club";
import { allowSubmissionDistributed, escapeHtml, notifyAdmins, notifyClient } from "./inquiry";
import { formatDay, inHorizon, isDayKey, todayKey } from "@/lib/calendar";
import { FRESH_DAYS, isFreshProfile } from "@/lib/freshness";
import { webAppUrl } from "./webapp-url";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AvailabilityWatch = {
  id: string;
  profileId: string;
  profileName: string;
  citySlug: string;
  availability: string;
  requestedDay: string | null;
  createdAt: string;
};

export type WatchRequestResult =
  { kind: "created"; watch: AvailabilityWatch } | { kind: "existing"; watch: AvailabilityWatch };

export type AvailabilityWatchNotificationRow = {
  watchId: string;
  userId: number;
  profileId: string;
  requestedDay: string | null;
  status: "active" | "cancelled";
};

/**
 * Select watchers affected by a real availability transition.
 *
 * This is deliberately pure and conservative: an all-dates watch matches any
 * released day, a date watch matches only that day, and cancelled/foreign
 * records never leak into the notification path. The caller supplies only
 * days returned by the DELETE ... RETURNING transition, so a retried write
 * cannot send the same release notification twice.
 */
export function selectAvailabilityWatchers(
  rows: readonly AvailabilityWatchNotificationRow[],
  profileId: string,
  releasedDays: readonly string[],
): AvailabilityWatchNotificationRow[] {
  const released = new Set(releasedDays);
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (row.status !== "active" || row.profileId !== profileId || seen.has(row.watchId))
      return false;
    const matches = row.requestedDay === null || released.has(row.requestedDay);
    if (matches) seen.add(row.watchId);
    return matches;
  });
}

let _schema: Promise<void> | null = null;

/** The calendar's 90-day window is also the maximum useful watch horizon. */
export function validWatchDay(day: string | null | undefined, today = todayKey()): boolean {
  return day == null || inHorizon(day, today);
}

export function normaliseWatchDay(day: string | null | undefined): string | null {
  if (day == null || day === "") return null;
  return isDayKey(day) ? day : null;
}

function ensureWatchlistSchema(): Promise<void> {
  if (!_schema) {
    _schema = (async () => {
      await ensureSchema();
      const s = sql();
      await s`
        CREATE TABLE IF NOT EXISTS client_availability_watches (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          tg_user_id BIGINT NOT NULL,
          profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          requested_day DATE,
          status TEXT NOT NULL DEFAULT 'active',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          CHECK (status IN ('active', 'cancelled'))
        )
      `;
      await s`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_client_watch_active
        ON client_availability_watches
          (tg_user_id, profile_id, COALESCE(requested_day, DATE '9999-12-31'))
        WHERE status = 'active'
      `;
      await s`
        CREATE INDEX IF NOT EXISTS idx_client_watch_user
        ON client_availability_watches (tg_user_id, status, created_at DESC)
      `;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

type WatchRow = {
  id: string;
  profile_id: string;
  profile_name: string;
  city_slug: string;
  availability: string;
  private: boolean;
  city_slugs: string[];
  requested_day: string | null;
  created_at: string;
};

type ProfileWatchTarget = {
  profile_id: string;
  profile_name: string;
  city_slug: string;
  availability: string;
  private: boolean;
  status: string;
  updated_at: string | null;
  city_slugs: string[];
};

function mapWatch(row: WatchRow): AvailabilityWatch {
  return {
    id: row.id,
    profileId: row.profile_id,
    profileName: row.profile_name,
    citySlug: row.city_slug,
    availability: row.availability,
    requestedDay: row.requested_day,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function assertWatchInput(profileId: string, requestedDay: string | null): string | null {
  if (!UUID_RE.test(profileId)) throw new Error("UNKNOWN_PROFILE");
  const day = normaliseWatchDay(requestedDay);
  if (requestedDay && !day) throw new Error("INVALID_DATE");
  if (!validWatchDay(day)) throw new Error("DATE_OUT_OF_RANGE");
  return day;
}

async function canWatchProfile(
  profileId: string,
  userId: number,
): Promise<ProfileWatchTarget | null> {
  const [profile] = await sql()<ProfileWatchTarget[]>`
    SELECT p.id::text AS profile_id, p.name AS profile_name, p.city_slug,
           p.availability, p.private, p.status,
           p.updated_at,
           COALESCE(
             array_agg(pl.city_slug) FILTER (WHERE pl.city_slug IS NOT NULL),
             ARRAY[p.city_slug]
           ) AS city_slugs
    FROM profiles p
    LEFT JOIN profile_locations pl ON pl.profile_id = p.id
    WHERE p.id = ${profileId}
    GROUP BY p.id
    LIMIT 1`;
  if (!profile || profile.status !== "published" || !isFreshProfile(profile.updated_at))
    throw new Error("PROFILE_UNAVAILABLE");
  if (profile.private) {
    const grants: AccessGrant[] = await getAccess(userId);
    if (!canView(grants, profile.city_slugs)) throw new Error("ACCESS_REQUIRED");
  }
  return profile;
}

/** Active watches one guest may keep; each one is a manager alert when it opens. */
export const MAX_ACTIVE_WATCHES = 20;

/** Save one private profile/date watch, idempotently. */
export async function saveAvailabilityWatch(input: {
  userId: number;
  username?: string | null;
  firstName?: string | null;
  profileId: string;
  requestedDay?: string | null;
}): Promise<WatchRequestResult> {
  if (!dbAvailable()) throw new Error("NO_DB");
  const day = assertWatchInput(input.profileId, input.requestedDay ?? null);
  await ensureWatchlistSchema();
  const profile = await canWatchProfile(input.profileId, input.userId);
  if (!profile) throw new Error("PROFILE_UNAVAILABLE");
  const s = sql();
  // Over the cap nothing is inserted; a watch already saved for this slot is
  // still returned below. Two parallel taps at the edge may both get in,
  // which is harmless: the cap is about runaway lists, not one extra row.
  const [inserted] = await s<{ id: string }[]>`
    INSERT INTO client_availability_watches (tg_user_id, profile_id, requested_day)
    SELECT ${input.userId}, ${input.profileId}, ${day}
    WHERE (
      SELECT count(*) FROM client_availability_watches
      WHERE tg_user_id = ${input.userId} AND status = 'active'
    ) < ${MAX_ACTIVE_WATCHES}
    ON CONFLICT DO NOTHING
    RETURNING id::text`;
  const [row] = await s<WatchRow[]>`
    SELECT w.id::text, w.profile_id::text, p.name AS profile_name,
           p.city_slug, p.availability, p.private,
           COALESCE(
             array_agg(pl.city_slug) FILTER (WHERE pl.city_slug IS NOT NULL),
             ARRAY[p.city_slug]
           ) AS city_slugs,
           to_char(w.requested_day, 'YYYY-MM-DD') AS requested_day,
           w.created_at
    FROM client_availability_watches w
    JOIN profiles p ON p.id = w.profile_id
    LEFT JOIN profile_locations pl ON pl.profile_id = p.id
    WHERE w.tg_user_id = ${input.userId} AND w.profile_id = ${input.profileId}
      AND w.status = 'active'
      AND w.requested_day IS NOT DISTINCT FROM ${day}::date
    GROUP BY w.id, p.id
    LIMIT 1`;
  if (!row) throw new Error(inserted ? "WATCH_SAVE_FAILED" : "WATCH_LIMIT");
  const watch = mapWatch(row);
  // Watch, cancel, watch again must not page the managers without end.
  if (inserted && (await allowSubmissionDistributed(`watch:${input.userId}`))) {
    const who = input.username
      ? `@${escapeHtml(input.username)}`
      : escapeHtml(input.firstName || "гость");
    const when = day ? formatDay(day, "ru", true) : "любую свободную дату";
    void notifyAdmins(
      [
        "👁 <b>Новый watchlist</b>",
        `Анкета: <b>${escapeHtml(profile.profile_name)}</b>`,
        `Когда: ${escapeHtml(when)}`,
        `От: ${who} (<code>${input.userId}</code>)`,
        "",
        "Клиент просит сообщить о доступности через личный контакт.",
      ].join("\n"),
    ).catch((e) => console.error("[watchlist] admin notification failed:", e));
  }
  return { kind: inserted ? "created" : "existing", watch };
}

export async function listAvailabilityWatches(
  userId: number,
  limit = 50,
): Promise<AvailabilityWatch[]> {
  if (!dbAvailable()) return [];
  await ensureWatchlistSchema();
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);
  const s = sql();
  const rows = await s<WatchRow[]>`
    SELECT w.id::text, w.profile_id::text, p.name AS profile_name,
           p.city_slug, p.availability, p.private,
           COALESCE(
             array_agg(pl.city_slug) FILTER (WHERE pl.city_slug IS NOT NULL),
             ARRAY[p.city_slug]
           ) AS city_slugs,
           to_char(w.requested_day, 'YYYY-MM-DD') AS requested_day,
           w.created_at
    FROM client_availability_watches w
    JOIN profiles p ON p.id = w.profile_id
    LEFT JOIN profile_locations pl ON pl.profile_id = p.id
    WHERE w.tg_user_id = ${userId} AND w.status = 'active' AND p.status = 'published'
      AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND p.updated_at <= now()
    GROUP BY w.id, p.id
    ORDER BY w.created_at DESC LIMIT ${safeLimit}`;
  const grants: AccessGrant[] = await getAccess(userId);
  return rows.filter((row) => !row.private || canView(grants, row.city_slugs)).map(mapWatch);
}

export async function cancelAvailabilityWatch(userId: number, id: string): Promise<boolean> {
  if (!dbAvailable()) return false;
  if (!UUID_RE.test(id)) return false;
  await ensureWatchlistSchema();
  const result = await sql()`
    UPDATE client_availability_watches SET status = 'cancelled', updated_at = now()
    WHERE id = ${id} AND tg_user_id = ${userId} AND status = 'active'`;
  return result.count > 0;
}

/**
 * Notify matching watchers after a calendar row was actually released.
 *
 * Sending is intentionally fire-and-forget from the admin calendar mutation:
 * a Telegram outage must never roll back or slow down the availability write.
 * Private profiles are checked again at delivery time so an expired grant
 * cannot learn that a closed profile became available.
 */
export async function notifyAvailabilityWatchers(
  profileId: string,
  releasedDays: readonly string[],
): Promise<number> {
  if (!dbAvailable() || !UUID_RE.test(profileId) || releasedDays.length === 0) return 0;
  await ensureWatchlistSchema();
  const days = [...new Set(releasedDays)].filter(isDayKey);
  if (days.length === 0) return 0;

  const s = sql();
  const rows = await s<
    (AvailabilityWatchNotificationRow & {
      profile_name: string;
      city_slug: string;
      city_slugs: string[];
      private: boolean;
    })[]
  >`
    SELECT w.id::text AS "watchId",
           w.tg_user_id::bigint AS "userId",
           w.profile_id::text AS "profileId",
           to_char(w.requested_day, 'YYYY-MM-DD') AS "requestedDay",
           w.status,
           p.name AS profile_name,
           p.city_slug,
           p.private,
           COALESCE(
             array_agg(pl.city_slug) FILTER (WHERE pl.city_slug IS NOT NULL),
             ARRAY[p.city_slug]
           ) AS city_slugs
    FROM client_availability_watches w
    JOIN profiles p ON p.id = w.profile_id
    LEFT JOIN profile_locations pl ON pl.profile_id = p.id
    WHERE w.profile_id = ${profileId}::uuid
      AND w.status = 'active'
      AND p.status = 'published'
      AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND p.updated_at <= now()
      AND p.availability <> 'unavailable'
      AND (w.requested_day IS NULL OR w.requested_day = ANY(${days}::date[]))
    GROUP BY w.id, p.id`;
  const selected = selectAvailabilityWatchers(rows, profileId, days);
  const base = webAppUrl();
  let queued = 0;
  await Promise.all(
    selected.map(async (row) => {
      const profile = rows.find((candidate) => candidate.watchId === row.watchId);
      if (!profile) return;
      const userId = Number(row.userId);
      if (!Number.isSafeInteger(userId) || userId <= 0) return;
      if (profile.private) {
        const grants = await getAccess(userId);
        if (!canView(grants, profile.city_slugs)) return;
      }
      const day = row.requestedDay ? formatDay(row.requestedDay, "ru", true) : null;
      const when = day ? `Дата ${day} снова свободна.` : "Появилось новое свободное окно.";
      const keyboard = base
        ? {
            inline_keyboard: [
              [{ text: "Открыть анкету", web_app: { url: `${base}/profiles/${profileId}` } }],
            ],
          }
        : undefined;
      const delivered = await notifyClient(
        userId,
        `✦ <b>${escapeHtml(profile.profile_name)}</b>\n${when}\n\nКонсьерж готов помочь оформить запрос.`,
        keyboard,
      );
      if (delivered) queued += 1;
    }),
  );
  return queued;
}
