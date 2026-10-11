import { dbAvailable, ensureSchema, sql } from "./db";
import { addDays, CALENDAR_HORIZON_DAYS, inHorizon, todayKey } from "@/lib/calendar";

// Availability calendar: the days a model is booked. Only the fact "busy" is
// stored, never who booked or why, so the calendar reveals nothing about
// guests. Guests see free and busy days on the profile; managers mark them in
// the admin panel.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let _ready: Promise<void> | null = null;

function ensureCalendarSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS profile_busy_days (
        profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        day DATE NOT NULL,
        PRIMARY KEY (profile_id, day)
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
export async function getBusyDays(profileId: string, publishedOnly = true): Promise<string[]> {
  if (!dbAvailable() || !UUID_RE.test(profileId)) return [];
  await ensureCalendarSchema();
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
  if (add.length)
    await s`
      INSERT INTO profile_busy_days (profile_id, day)
      SELECT ${profileId}::uuid, d::date FROM unnest(${add}::text[]) AS d
      ON CONFLICT DO NOTHING`;
  if (remove.length)
    await s`
      DELETE FROM profile_busy_days
      WHERE profile_id = ${profileId} AND day = ANY(${remove}::date[])`;
}

/** Past days carry no information; the daily retention sweep drops them. */
export async function purgePastBusyDays(): Promise<void> {
  if (!dbAvailable()) return;
  await ensureCalendarSchema();
  await sql()`DELETE FROM profile_busy_days WHERE day < ${todayKey()}::date`;
}
