import { dbAvailable, sql } from "./db";
import { adminIds } from "./telegram-auth";
import { ensureWelcomeSchema } from "./welcome";
import { outreachBlocked } from "./outreach-guard";
import { FRESH_DAYS } from "@/lib/freshness";

// A Telegram guest who opened the request form and left without sending it
// gets one gentle note in the bot a couple of hours later: the profile they
// were looking at and a button back to the form. At most once every
// REPEAT_DAYS days, never after they sent a request, never to people who
// blocked the bot or tapped "Не присылать такие сообщения" (the same opt-out
// as the welcome series).

export const AFTER_HOURS = 2;
/** Forms older than this are not followed up: the moment has passed. */
export const STALE_HOURS = 48;
export const REPEAT_DAYS = 14;

let _ready: Promise<void> | null = null;

export function ensureFollowupSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureWelcomeSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS form_followups (
        tg_user_id BIGINT PRIMARY KEY,
        profile_id UUID,
        opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        sent_at TIMESTAMPTZ
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The guest opened the request form (for a profile, or the general one). */
export async function noteFormOpen(userId: number, profileId: string | null): Promise<void> {
  if (!dbAvailable()) return;
  await ensureFollowupSchema();
  const pid = profileId && UUID_RE.test(profileId) ? profileId : null;
  await sql()`
    INSERT INTO form_followups (tg_user_id, profile_id, opened_at) VALUES (${userId}, ${pid}, now())
    ON CONFLICT (tg_user_id) DO UPDATE SET profile_id = EXCLUDED.profile_id, opened_at = now()`;
}

export type DueFollowup = {
  userId: number;
  profileId: string | null;
  profileName: string | null;
  locale: string | null;
};

/** Follow-ups due now, each claimed (sent_at set) before it is returned. */
export async function takeDueFollowups(limit = 50): Promise<DueFollowup[]> {
  if (!dbAvailable()) return [];
  await ensureFollowupSchema();
  const admins = adminIds();
  const claimed = (
    await sql()<
      {
        tg_user_id: number;
        profile_id: string | null;
        name: string | null;
        locale: string | null;
      }[]
    >`
    WITH due AS (
      SELECT f.tg_user_id FROM form_followups f
      WHERE f.opened_at < now() - make_interval(hours => ${AFTER_HOURS})
        AND f.opened_at > now() - make_interval(hours => ${STALE_HOURS})
        AND (f.sent_at IS NULL OR f.sent_at < now() - make_interval(days => ${REPEAT_DAYS}))
        AND NOT (f.tg_user_id = ANY(${admins.length ? admins : [0]}::bigint[]))
        AND NOT EXISTS (SELECT 1 FROM leads l
          WHERE l.tg_user_id = f.tg_user_id
            AND l.created_at > f.opened_at - make_interval(hours => ${STALE_HOURS}))
        AND NOT EXISTS (SELECT 1 FROM clients c
          WHERE c.tg_user_id = f.tg_user_id AND c.bot_blocked_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM welcome_series w
          WHERE w.tg_user_id = f.tg_user_id AND w.stopped_at IS NOT NULL)
      ORDER BY f.opened_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE form_followups f SET sent_at = now()
    FROM due
    WHERE f.tg_user_id = due.tg_user_id
    RETURNING f.tg_user_id, f.profile_id,
      (SELECT p.name FROM profiles p
        WHERE p.id = f.profile_id AND p.status = 'published' AND NOT p.private
          AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
          AND p.updated_at <= now()) AS name,
      (SELECT COALESCE(c.locale, c.language_code) FROM clients c
        WHERE c.tg_user_id = f.tg_user_id LIMIT 1) AS locale`
  ).map((r) => ({
    userId: Number(r.tg_user_id),
    profileId: r.name ? r.profile_id : null,
    profileName: r.name,
    locale: r.locale,
  }));
  // Claimed either way: someone on the marketing stop list is simply skipped.
  const due: DueFollowup[] = [];
  for (const d of claimed) {
    if (!(await outreachBlocked(d.userId, "unsolicited"))) due.push(d);
  }
  return due;
}
