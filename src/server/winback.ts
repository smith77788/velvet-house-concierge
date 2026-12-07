import { dbAvailable, getSettings, sql } from "./db";
import { adminIds } from "./telegram-auth";
import { ensureWelcomeSchema } from "./welcome";
import { ensureAlertSchema, type AlertProfile } from "./profile-alerts";
import { outreachBlocked } from "./outreach-guard";
import { FRESH_DAYS as PROFILE_FRESH_DAYS } from "@/lib/freshness";

// Win-back: someone who opened the bot weeks ago, looked, never sent a request
// and never came back is written to once, and only when the catalogue really
// changed for them: at least MIN_NEW new profiles with photos (in their city
// when known) since they were last seen. One message per person, ever, with a
// way to get such news regularly (/news) and a way out ("Не присылать").
// The welcome series covers the first days; this reaches the rest of the base.

export const AWAY_DAYS = 14;
export const MIN_NEW = 3;
export const SHOW = 3;
export const WINBACK_SETTING = "winback";

let _ready: Promise<void> | null = null;

export function ensureWinbackSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureWelcomeSchema();
    await ensureAlertSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS winback_sent (
        tg_user_id BIGINT PRIMARY KEY,
        new_profiles INT NOT NULL,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export async function winbackEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[WINBACK_SETTING] ?? "").trim() !== "0";
}

export type DueWinback = {
  userId: number;
  city: string;
  locale: string | null;
  newCount: number;
  profiles: AlertProfile[];
};

/** People due a win-back now, each claimed (once per person, ever) before it is returned. */
export async function takeDueWinbacks(limit = 30): Promise<DueWinback[]> {
  if (!dbAvailable() || !(await winbackEnabled())) return [];
  await ensureWinbackSchema();
  const s = sql();
  const admins = adminIds();
  const people = await s<
    { tg_user_id: number; city: string; locale: string | null; new_count: number }[]
  >`
    SELECT c.tg_user_id, c.city, COALESCE(c.locale, c.language_code) AS locale,
      (SELECT COUNT(*)::int FROM profiles p
        WHERE p.status = 'published' AND NOT p.private
          AND p.created_at > c.last_seen_at
          AND p.updated_at > now() - ${PROFILE_FRESH_DAYS}::int * interval '1 day'
          AND p.updated_at <= now()
          AND (c.city = '' OR p.city_slug = c.city)
          AND EXISTS (SELECT 1 FROM photos ph WHERE ph.profile_id = p.id)) AS new_count
    FROM clients c
    WHERE c.tg_user_id IS NOT NULL
      AND c.bot_started_at IS NOT NULL
      AND c.last_seen_at < now() - make_interval(days => ${AWAY_DAYS})
      AND c.bot_blocked_at IS NULL
      AND NOT (c.tg_user_id = ANY(${admins.length ? admins : [0]}::bigint[]))
      AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.tg_user_id = c.tg_user_id)
      AND NOT EXISTS (SELECT 1 FROM winback_sent x WHERE x.tg_user_id = c.tg_user_id)
      AND NOT EXISTS (SELECT 1 FROM welcome_series w
        WHERE w.tg_user_id = c.tg_user_id AND w.stopped_at IS NOT NULL)
      -- Subscribers already hear about new profiles.
      AND NOT EXISTS (SELECT 1 FROM profile_alerts a
        WHERE a.tg_user_id = c.tg_user_id AND a.stopped_at IS NULL)
    ORDER BY c.last_seen_at DESC
    LIMIT ${limit * 4}`;
  const due: DueWinback[] = [];
  for (const p of people) {
    if (due.length >= limit) break;
    if (p.new_count < MIN_NEW) continue;
    const userId = Number(p.tg_user_id);
    if (await outreachBlocked(userId, "unsolicited")) continue;
    const claimed = await s`
      INSERT INTO winback_sent (tg_user_id, new_profiles) VALUES (${userId}, ${p.new_count})
      ON CONFLICT DO NOTHING RETURNING tg_user_id`;
    if (!claimed.length) continue;
    const city = (p.city ?? "").trim();
    const profiles = await s<AlertProfile[]>`
      SELECT p.id, p.name, p.age, p.city_slug FROM profiles p
      WHERE p.status = 'published' AND NOT p.private
        AND p.updated_at > now() - ${PROFILE_FRESH_DAYS}::int * interval '1 day'
        AND p.updated_at <= now()
        AND (${city} = '' OR p.city_slug = ${city})
        AND EXISTS (SELECT 1 FROM photos ph WHERE ph.profile_id = p.id)
      ORDER BY p.created_at DESC
      LIMIT ${SHOW}`;
    due.push({ userId, city, locale: p.locale, newCount: p.new_count, profiles });
  }
  return due;
}

export async function winbackStats(days = 30): Promise<{ sent: number; requested: number }> {
  if (!dbAvailable()) return { sent: 0, requested: 0 };
  await ensureWinbackSchema();
  const [r] = await sql()<{ sent: number; requested: number }[]>`
    SELECT COUNT(*)::int AS sent,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM leads l
        WHERE l.tg_user_id = w.tg_user_id AND l.created_at > w.sent_at))::int AS requested
    FROM winback_sent w
    WHERE w.sent_at > now() - make_interval(days => ${days})`;
  return r ?? { sent: 0, requested: 0 };
}
