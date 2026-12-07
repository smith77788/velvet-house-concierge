import { dbAvailable, ensureSchema, sql } from "./db";
import { ensureCrmSchema } from "./crm";
import { outreachBlocked } from "./outreach-guard";
import { FRESH_DAYS as PROFILE_FRESH_DAYS } from "@/lib/freshness";

// "New profiles" alerts: a guest who asks for it gets a short note when new
// profiles appear in their city, at most once every GAP_DAYS days, with up to
// three profiles and a way out. Opt-in only (a button or /news), so the bot
// never writes to someone who didn't ask. It brings back people who looked
// once, found nobody to their taste and would otherwise never return.

export const GAP_DAYS = 3;
/** Only profiles added within this window count as new. */
export const FRESH_DAYS = 14;
export const PER_ALERT = 3;

let _ready: Promise<void> | null = null;

export function ensureAlertSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await ensureCrmSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS profile_alerts (
        tg_user_id BIGINT PRIMARY KEY,
        city TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_sent_at TIMESTAMPTZ,
        stopped_at TIMESTAMPTZ
      )
    `;
    // When the guest last asked for alerts (the stop list honours later opt-outs).
    await sql()`ALTER TABLE profile_alerts ADD COLUMN IF NOT EXISTS requested_at TIMESTAMPTZ NOT NULL DEFAULT now()`;
    await sql()`
      CREATE TABLE IF NOT EXISTS profile_alerts_sent (
        tg_user_id BIGINT NOT NULL,
        profile_id UUID NOT NULL,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (tg_user_id, profile_id)
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** Turn alerts on, for the guest's city when we know it (every city otherwise). */
export async function subscribeAlerts(userId: number): Promise<{ city: string }> {
  await ensureAlertSchema();
  const [c] = await sql()<{ city: string }[]>`
    SELECT city FROM clients WHERE tg_user_id = ${userId} ORDER BY updated_at DESC NULLS LAST LIMIT 1`;
  const city = (c?.city ?? "").trim();
  await sql()`
    INSERT INTO profile_alerts (tg_user_id, city) VALUES (${userId}, ${city})
    ON CONFLICT (tg_user_id) DO UPDATE SET stopped_at = NULL, city = EXCLUDED.city, requested_at = now()`;
  return { city };
}

/** The guest picked the city of their alerts themselves ("" = every city); turns them on. */
export async function setAlertCity(userId: number, city: string): Promise<void> {
  await ensureAlertSchema();
  await sql()`
    INSERT INTO profile_alerts (tg_user_id, city) VALUES (${userId}, ${city})
    ON CONFLICT (tg_user_id) DO UPDATE SET stopped_at = NULL, city = EXCLUDED.city, requested_at = now()`;
}

export async function stopAlerts(userId: number): Promise<void> {
  await ensureAlertSchema();
  await sql()`UPDATE profile_alerts SET stopped_at = now() WHERE tg_user_id = ${userId}`;
}

export async function alertsOn(userId: number): Promise<boolean> {
  await ensureAlertSchema();
  const [r] = await sql()`
    SELECT 1 FROM profile_alerts WHERE tg_user_id = ${userId} AND stopped_at IS NULL`;
  return !!r;
}

export type AlertProfile = { id: string; name: string; age: number; city_slug: string };
export type DueAlert = {
  userId: number;
  city: string;
  locale: string | null;
  profiles: AlertProfile[];
};

/**
 * Alerts due now: subscribers not written to in GAP_DAYS days who have new
 * published, open profiles with photos (in their city when set) they were not
 * told about. Each is claimed and logged in one transaction, so a profile is
 * announced to a person once even if sweeps overlap.
 */
export async function takeDueAlerts(limit = 100): Promise<DueAlert[]> {
  if (!dbAvailable()) return [];
  await ensureAlertSchema();
  const subs = await sql()<
    { tg_user_id: number; city: string; locale: string | null; requested_at: Date }[]
  >`
    SELECT a.tg_user_id, a.city, a.requested_at,
      (SELECT COALESCE(c.locale, c.language_code) FROM clients c
        WHERE c.tg_user_id = a.tg_user_id LIMIT 1) AS locale
    FROM profile_alerts a
    WHERE a.stopped_at IS NULL
      AND (a.last_sent_at IS NULL OR a.last_sent_at < now() - make_interval(days => ${GAP_DAYS}))
      AND NOT EXISTS (SELECT 1 FROM clients c
        WHERE c.tg_user_id = a.tg_user_id AND c.bot_blocked_at IS NOT NULL)
    ORDER BY a.last_sent_at NULLS FIRST
    LIMIT ${limit}`;
  const due: DueAlert[] = [];
  for (const s of subs) {
    if (await outreachBlocked(Number(s.tg_user_id), "requested", new Date(s.requested_at)))
      continue;
    const out = await sql().begin(async (tx) => {
      const profiles = await tx<AlertProfile[]>`
        SELECT p.id, p.name, p.age, p.city_slug
        FROM profiles p, profile_alerts a
        WHERE a.tg_user_id = ${s.tg_user_id}
          AND p.status = 'published' AND NOT p.private
          AND p.created_at > GREATEST(a.created_at, now() - make_interval(days => ${FRESH_DAYS}))
          AND p.updated_at > now() - ${PROFILE_FRESH_DAYS}::int * interval '1 day'
          AND p.updated_at <= now()
          AND (a.city = '' OR p.city_slug = a.city)
          AND EXISTS (SELECT 1 FROM photos ph WHERE ph.profile_id = p.id)
          AND NOT EXISTS (SELECT 1 FROM profile_alerts_sent x
            WHERE x.tg_user_id = a.tg_user_id AND x.profile_id = p.id)
        ORDER BY p.created_at DESC
        LIMIT ${PER_ALERT}`;
      if (!profiles.length) return null;
      const claimed = await tx`
        UPDATE profile_alerts SET last_sent_at = now()
        WHERE tg_user_id = ${s.tg_user_id} AND stopped_at IS NULL
          AND (last_sent_at IS NULL OR last_sent_at < now() - make_interval(days => ${GAP_DAYS}))
        RETURNING tg_user_id`;
      if (!claimed.length) return null;
      for (const p of profiles) {
        await tx`
          INSERT INTO profile_alerts_sent (tg_user_id, profile_id) VALUES (${s.tg_user_id}, ${p.id})
          ON CONFLICT DO NOTHING`;
      }
      return profiles;
    });
    if (out) {
      due.push({ userId: Number(s.tg_user_id), city: s.city, locale: s.locale, profiles: out });
    }
  }
  return due;
}

export async function alertStats(): Promise<{ subscribed: number; sent30: number }> {
  if (!dbAvailable()) return { subscribed: 0, sent30: 0 };
  await ensureAlertSchema();
  const [r] = await sql()<{ subscribed: number; sent30: number }[]>`
    SELECT
      (SELECT COUNT(*)::int FROM profile_alerts WHERE stopped_at IS NULL) AS subscribed,
      (SELECT COUNT(DISTINCT tg_user_id)::int FROM profile_alerts_sent
        WHERE sent_at > now() - interval '30 days') AS sent30`;
  return r ?? { subscribed: 0, sent30: 0 };
}
