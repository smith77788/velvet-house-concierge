import { dbAvailable, getSettings, sql } from "./db";
import { ensureCrmSchema } from "./crm";
import { adminIds } from "./telegram-auth";

// Interest signals: a guest who started the bot recently and has not sent a
// request yet opens the app or looks at profiles. That is the moment a
// manager's message lands best, so the manager (the client's own one, else
// everyone who reads requests) gets one short alert with what the guest
// looked at. At most one alert per guest every REPEAT_HOURS; the owner turns
// it off with /set warm_signals 0.

export const WINDOW_DAYS = 14;
export const REPEAT_HOURS = 20;
/** Only activity this fresh counts: an old view is not "right now". */
export const FRESH_MINUTES = 30;
export const WARM_SETTING = "warm_signals";

let _ready: Promise<void> | null = null;

export function ensureWarmSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureCrmSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS warm_signals (
        client_id UUID PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export async function warmSignalsEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[WARM_SETTING] ?? "").trim() !== "0";
}

export type WarmSignal = {
  clientId: string;
  tgUserId: number;
  name: string;
  username: string | null;
  managerId: number | null;
  /** Profiles viewed in the last day, newest first. */
  viewed: string[];
  appOpens: number;
  hoursSinceStart: number;
};

const VIEW_PREFIX = "Смотрел анкету: ";

/** Names of viewed profiles from event summaries, newest first, without repeats. */
export function viewedProfiles(summaries: string[]): string[] {
  const names = summaries
    .filter((s) => s.startsWith(VIEW_PREFIX))
    .map((s) => s.slice(VIEW_PREFIX.length).trim())
    .filter(Boolean);
  return [...new Set(names)];
}

/** Guests warm right now, each claimed so a second sweep never alerts twice. */
export async function takeWarmSignals(limit = 20): Promise<WarmSignal[]> {
  if (!dbAvailable() || !(await warmSignalsEnabled())) return [];
  await ensureWarmSchema();
  const s = sql();
  const admins = adminIds();
  const rows = await s<
    {
      id: string;
      tg_user_id: number;
      display_name: string;
      tg_username: string | null;
      manager_id: number | null;
      h_start: number;
    }[]
  >`
    SELECT c.id, c.tg_user_id, c.display_name, c.tg_username, c.manager_id,
      EXTRACT(EPOCH FROM now() - c.bot_started_at) / 3600 AS h_start
    FROM clients c
    LEFT JOIN warm_signals w ON w.client_id = c.id
    WHERE c.tg_user_id IS NOT NULL
      AND c.bot_started_at > now() - make_interval(days => ${WINDOW_DAYS})
      AND c.bot_blocked_at IS NULL
      AND c.status <> 'blocked'
      AND (w.sent_at IS NULL OR w.sent_at < now() - make_interval(hours => ${REPEAT_HOURS}))
      AND NOT (c.tg_user_id = ANY(${admins.length ? admins : [0]}::bigint[]))
      AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.tg_user_id = c.tg_user_id OR l.client_id = c.id)
      AND EXISTS (
        SELECT 1 FROM client_events e
        WHERE e.client_id = c.id AND e.kind IN ('app_open', 'profile_view')
          AND e.created_at > now() - make_interval(mins => ${FRESH_MINUTES}))
    ORDER BY c.bot_started_at DESC
    LIMIT ${limit}`;
  const out: WarmSignal[] = [];
  for (const r of rows) {
    const claimed = await s`
      INSERT INTO warm_signals (client_id, sent_at) VALUES (${r.id}, now())
      ON CONFLICT (client_id) DO UPDATE SET sent_at = now()
      WHERE warm_signals.sent_at < now() - make_interval(hours => ${REPEAT_HOURS})
      RETURNING client_id`;
    if (!claimed.length) continue;
    const events = await s<{ kind: string; summary: string }[]>`
      SELECT kind, summary FROM client_events
      WHERE client_id = ${r.id} AND kind IN ('app_open', 'profile_view')
        AND created_at > now() - interval '24 hours'
      ORDER BY created_at DESC`;
    out.push({
      clientId: r.id,
      tgUserId: Number(r.tg_user_id),
      name: r.display_name,
      username: r.tg_username,
      managerId: r.manager_id ? Number(r.manager_id) : null,
      viewed: viewedProfiles(events.filter((e) => e.kind === "profile_view").map((e) => e.summary)),
      appOpens: events.filter((e) => e.kind === "app_open").length,
      hoursSinceStart: Number(r.h_start),
    });
  }
  return out;
}
