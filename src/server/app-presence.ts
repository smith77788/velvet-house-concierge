import { dbAvailable, getSettings, sql } from "./db";
import { ensureCrmSchema } from "./crm";
import { adminIds } from "./telegram-auth";
import { ensureWarmSchema } from "./warm-signals";

// Who has the Mini App open right now, and who came back.
//
// While the app is visible it sends a light heartbeat (one row update every
// HEARTBEAT_SEC, plus one on every screen change). Heartbeats within
// SESSION_GAP_MIN of each other form one visit ("session"); a visit is "live"
// while its last heartbeat is younger than LIVE_SEC and the app was not hidden.
//
// Managers see live visits in the admin ("Сейчас в приложении"), and the bot
// tells a client's manager when a guest who was here before comes back:
// that second, third look is the strongest sign of intent we have.
//
// Privacy: only signed Telegram users, never admins, only the screen kind and
// the profile name (no raw URLs, no search text), and visits older than
// RETENTION_DAYS are deleted.

export const HEARTBEAT_SEC = 30;
export const LIVE_SEC = 75;
export const SESSION_GAP_MIN = 20;
export const RETENTION_DAYS = 30;
/** A visit is reported once the guest has had a moment to look around. */
export const SETTLE_SEC = 90;
/** At most one "came back" alert per guest in this many hours. */
export const RETURN_COOLDOWN_HOURS = 3;
export const RETURN_SETTING = "return_signals";

export type Screen =
  | "home"
  | "catalog"
  | "profile"
  | "booking"
  | "requests"
  | "chats"
  | "account"
  | "club"
  | "favorites"
  | "other";

export const SCREEN_LABEL: Record<Screen, string> = {
  home: "Главная",
  catalog: "Каталог",
  profile: "Анкета",
  booking: "Оформляет заявку",
  requests: "Заявки",
  chats: "Чаты",
  account: "Личный кабинет",
  club: "Клуб и доступ",
  favorites: "Избранное",
  other: "Другой экран",
};

/** The kind of screen behind a path: only this is stored, never the URL. */
export function screenOf(path: string): Screen {
  const p = (path.split(/[?#]/)[0] || "/").replace(/\/+$/, "") || "/";
  if (p === "/") return "home";
  if (/^\/profiles\/[^/]+$/.test(p)) return "profile";
  if (p === "/profiles" || p.startsWith("/cities") || p === "/match" || p === "/compare")
    return "catalog";
  if (p.startsWith("/book/") || p === "/send" || p.startsWith("/quote-lock")) return "booking";
  if (p.startsWith("/request-room")) return "requests";
  if (p.startsWith("/chats")) return "chats";
  if (p === "/me") return "account";
  if (p === "/premium" || p === "/privileges" || p === "/drop") return "club";
  if (p === "/shortlist" || p === "/watchlist") return "favorites";
  return "other";
}

let _ready: Promise<void> | null = null;

export function ensurePresenceSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureCrmSchema();
    await ensureWarmSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS app_sessions (
        id BIGSERIAL PRIMARY KEY,
        client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        hidden BOOLEAN NOT NULL DEFAULT false,
        screen TEXT NOT NULL DEFAULT 'home',
        profile_id UUID,
        profile_name TEXT,
        views TEXT[] NOT NULL DEFAULT '{}',
        booking BOOLEAN NOT NULL DEFAULT false,
        beats INT NOT NULL DEFAULT 1,
        alerted_at TIMESTAMPTZ
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_app_sessions_client
      ON app_sessions(client_id, last_seen_at DESC)`;
    await s`CREATE INDEX IF NOT EXISTS idx_app_sessions_seen ON app_sessions(last_seen_at DESC)`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export async function returnSignalsEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[RETURN_SETTING] ?? "").trim() !== "0";
}

export type Beat = {
  path: string;
  profileId?: string | null;
  profileName?: string | null;
  /** The app went to the background or is closing. */
  hidden?: boolean;
};

/**
 * One heartbeat from a guest's Mini App. Extends the current visit or starts
 * a new one. Returns the visit id, or null when the guest has no client card.
 */
export async function recordBeat(tgUserId: number, beat: Beat): Promise<number | null> {
  if (!dbAvailable()) return null;
  await ensurePresenceSchema();
  const s = sql();
  const [c] = await s<{ id: string }[]>`
    SELECT id FROM clients WHERE tg_user_id = ${tgUserId} ORDER BY last_seen_at DESC LIMIT 1`;
  if (!c) return null;
  const screen = screenOf(beat.path);
  const onProfile = screen === "profile";
  const profileId = onProfile ? (beat.profileId ?? null) : null;
  const profileName = onProfile ? (beat.profileName?.trim().slice(0, 120) ?? null) : null;
  const hidden = !!beat.hidden;
  const [cur] = await s<{ id: string }[]>`
    UPDATE app_sessions SET
      last_seen_at = now(),
      hidden = ${hidden},
      screen = CASE WHEN ${hidden} THEN screen ELSE ${screen} END,
      profile_id = CASE WHEN ${hidden} THEN profile_id ELSE ${profileId}::uuid END,
      profile_name = CASE WHEN ${hidden} THEN profile_name ELSE ${profileName} END,
      views = CASE WHEN ${profileName}::text IS NOT NULL AND NOT (${profileName}::text = ANY(views))
        THEN array_append(views, ${profileName}::text) ELSE views END,
      booking = booking OR ${screen === "booking"},
      beats = beats + 1
    WHERE id = (
      SELECT id FROM app_sessions WHERE client_id = ${c.id}
        AND last_seen_at > now() - make_interval(mins => ${SESSION_GAP_MIN})
      ORDER BY last_seen_at DESC LIMIT 1)
    RETURNING id`;
  if (cur) return Number(cur.id);
  // A "hidden" beat never opens a visit: the app is closing, not opening.
  if (hidden) return null;
  const [made] = await s<{ id: string }[]>`
    INSERT INTO app_sessions (client_id, screen, profile_id, profile_name, views, booking)
    VALUES (${c.id}, ${screen}, ${profileId}, ${profileName},
      ${profileName ? [profileName] : []}::text[], ${screen === "booking"})
    RETURNING id`;
  return Number(made.id);
}

export type LiveGuest = {
  clientId: string;
  tgUserId: number | null;
  name: string;
  username: string | null;
  managerId: number | null;
  live: boolean;
  screen: Screen;
  screenLabel: string;
  profileId: string | null;
  profileName: string | null;
  /** Profiles opened in this visit, in order. */
  views: string[];
  booking: boolean;
  startedAt: string;
  lastSeenAt: string;
  /** Visits in the last 7 days, this one included. */
  visits7d: number;
  leads: number;
};

/**
 * Guests in the app now (live) and those who left within `recentMin`, newest
 * first. One query; the admin polls it every few seconds while it is open.
 */
export async function livePresence(recentMin = 60, limit = 100): Promise<LiveGuest[]> {
  if (!dbAvailable()) return [];
  await ensurePresenceSchema();
  const admins = adminIds();
  const rows = await sql()<
    {
      client_id: string;
      tg_user_id: number | null;
      display_name: string;
      tg_username: string | null;
      manager_id: number | null;
      live: boolean;
      screen: Screen;
      profile_id: string | null;
      profile_name: string | null;
      views: string[];
      booking: boolean;
      started_at: Date;
      last_seen_at: Date;
      visits7d: number;
      leads: number;
    }[]
  >`
    SELECT DISTINCT ON (a.client_id)
      a.client_id, c.tg_user_id, c.display_name, c.tg_username, c.manager_id,
      (NOT a.hidden AND a.last_seen_at > now() - make_interval(secs => ${LIVE_SEC})) AS live,
      a.screen, a.profile_id, a.profile_name, a.views, a.booking, a.started_at, a.last_seen_at,
      (SELECT COUNT(*)::int FROM app_sessions x
        WHERE x.client_id = a.client_id AND x.started_at > now() - interval '7 days') AS visits7d,
      (SELECT COUNT(*)::int FROM leads l
        WHERE l.client_id = a.client_id OR (c.tg_user_id IS NOT NULL AND l.tg_user_id = c.tg_user_id)) AS leads
    FROM app_sessions a
    JOIN clients c ON c.id = a.client_id
    WHERE a.last_seen_at > now() - make_interval(mins => ${recentMin})
      AND c.status <> 'blocked'
      AND NOT (COALESCE(c.tg_user_id, 0) = ANY(${admins.length ? admins : [0]}::bigint[]))
    ORDER BY a.client_id, a.last_seen_at DESC`;
  return rows
    .map((r): LiveGuest => ({
      clientId: r.client_id,
      tgUserId: r.tg_user_id ? Number(r.tg_user_id) : null,
      name: r.display_name,
      username: r.tg_username,
      managerId: r.manager_id ? Number(r.manager_id) : null,
      live: r.live,
      screen: r.screen,
      screenLabel: SCREEN_LABEL[r.screen] ?? SCREEN_LABEL.other,
      profileId: r.profile_id,
      profileName: r.profile_name,
      views: r.views,
      booking: r.booking,
      startedAt: new Date(r.started_at).toISOString(),
      lastSeenAt: new Date(r.last_seen_at).toISOString(),
      visits7d: r.visits7d,
      leads: r.leads,
    }))
    .sort((a, b) => Number(b.live) - Number(a.live) || b.lastSeenAt.localeCompare(a.lastSeenAt))
    .slice(0, limit);
}

export type ReturnSignal = {
  clientId: string;
  tgUserId: number;
  name: string;
  username: string | null;
  managerId: number | null;
  live: boolean;
  screenLabel: string;
  profileName: string | null;
  /** Profiles opened in this visit. */
  views: string[];
  /** Of those, the ones also opened in an earlier visit: name → earlier visits. */
  repeatViews: { name: string; times: number }[];
  booking: boolean;
  visits7d: number;
  /** Hours since the previous visit (or earlier app activity), if known. */
  hoursSincePrev: number | null;
  leads: number;
};

/**
 * Guests who came back to the app after an earlier visit, claimed so each
 * visit is reported once and each guest at most once per cooldown. A guest
 * still within the first-interest alert (warm signals) in the last half hour
 * is left to that alert.
 */
export async function takeReturnSignals(limit = 20): Promise<ReturnSignal[]> {
  if (!dbAvailable() || !(await returnSignalsEnabled())) return [];
  await ensurePresenceSchema();
  const s = sql();
  const admins = adminIds();
  const rows = await s<
    {
      id: string;
      client_id: string;
      tg_user_id: number;
      display_name: string;
      tg_username: string | null;
      manager_id: number | null;
      live: boolean;
      screen: Screen;
      profile_name: string | null;
      views: string[];
      booking: boolean;
      prev_at: Date | null;
    }[]
  >`
    SELECT a.id, a.client_id, c.tg_user_id, c.display_name, c.tg_username, c.manager_id,
      (NOT a.hidden AND a.last_seen_at > now() - make_interval(secs => ${LIVE_SEC})) AS live,
      a.screen, a.profile_name, a.views, a.booking,
      GREATEST(
        (SELECT MAX(p.last_seen_at) FROM app_sessions p
          WHERE p.client_id = a.client_id AND p.id <> a.id AND p.started_at < a.started_at),
        (SELECT MAX(e.created_at) FROM client_events e
          WHERE e.client_id = a.client_id AND e.kind IN ('app_open', 'profile_view')
            AND e.created_at < a.started_at - make_interval(mins => ${SESSION_GAP_MIN}))
      ) AS prev_at
    FROM app_sessions a
    JOIN clients c ON c.id = a.client_id
    WHERE a.alerted_at IS NULL
      AND a.started_at > now() - interval '30 minutes'
      AND (a.started_at < now() - make_interval(secs => ${SETTLE_SEC}) OR a.booking)
      AND c.tg_user_id IS NOT NULL
      AND c.status <> 'blocked'
      AND c.bot_blocked_at IS NULL
      AND NOT (c.tg_user_id = ANY(${admins.length ? admins : [0]}::bigint[]))
      AND NOT EXISTS (
        SELECT 1 FROM app_sessions q WHERE q.client_id = a.client_id
          AND q.alerted_at > now() - make_interval(hours => ${RETURN_COOLDOWN_HOURS}))
      AND NOT EXISTS (
        SELECT 1 FROM warm_signals w WHERE w.client_id = a.client_id
          AND w.sent_at > now() - interval '30 minutes')
    ORDER BY a.started_at
    LIMIT ${limit}`;
  const out: ReturnSignal[] = [];
  for (const r of rows) {
    // Only a return counts: a first-ever visit is the warm signal's job.
    if (!r.prev_at) continue;
    const claimed = await s`
      UPDATE app_sessions SET alerted_at = now() WHERE id = ${r.id} AND alerted_at IS NULL
      RETURNING id`;
    if (!claimed.length) continue;
    const [stats] = await s<{ visits7d: number; leads: number }[]>`
      SELECT
        (SELECT COUNT(*)::int FROM app_sessions
          WHERE client_id = ${r.client_id} AND started_at > now() - interval '7 days') AS visits7d,
        (SELECT COUNT(*)::int FROM leads
          WHERE client_id = ${r.client_id} OR tg_user_id = ${r.tg_user_id}) AS leads`;
    const repeats = r.views.length
      ? await s<{ name: string; times: number }[]>`
          SELECT v AS name, COUNT(*)::int AS times
          FROM app_sessions p, unnest(p.views) AS v
          WHERE p.client_id = ${r.client_id} AND p.id <> ${r.id}
            AND p.started_at > now() - interval '30 days' AND v = ANY(${r.views}::text[])
          GROUP BY v ORDER BY times DESC`
      : [];
    out.push({
      clientId: r.client_id,
      tgUserId: Number(r.tg_user_id),
      name: r.display_name,
      username: r.tg_username,
      managerId: r.manager_id ? Number(r.manager_id) : null,
      live: r.live,
      screenLabel: SCREEN_LABEL[r.screen] ?? SCREEN_LABEL.other,
      profileName: r.profile_name,
      views: r.views,
      repeatViews: repeats,
      booking: r.booking,
      visits7d: stats.visits7d,
      hoursSincePrev: (Date.now() - new Date(r.prev_at).getTime()) / 3_600_000,
      leads: stats.leads,
    });
  }
  return out;
}

/** Drop visits older than the retention window. */
export async function prunePresence(): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensurePresenceSchema();
  const gone = await sql()`
    DELETE FROM app_sessions WHERE last_seen_at < now() - make_interval(days => ${RETENTION_DAYS})
    RETURNING id`;
  return gone.length;
}
