import { dbAvailable, sql } from "./db";
import { addEvent, ensureCrmSchema } from "./crm";
import { ensureClubSchema } from "./club";
import { adminIds } from "./telegram-auth";

// Mass messages to bot users and who can still receive them.
//
// Two ways in: the owner's /broadcast in the bot (copies one composed message)
// and the «Рассылки» tab in the admin (text + one button). Both use the same
// audience rules, and the admin path is a queue in the database that the bot
// process works through slowly (see src/bot/broadcast-worker.ts), so a deploy
// or restart mid-way resumes instead of losing or repeating messages.
//
// People who only opened the Mini App (from a post or link) and never pressed
// «Start» cannot get a Telegram message from the bot. They are still in the
// audience: the worker tries Telegram first (they may have allowed messages
// from inside the app) and otherwise puts the text into their in-app chat with
// the manager, which they see with a badge the next time they open the app.
// Who is never written to: who blocked the bot, who pressed «Не присылать рассылки», the black list
// and the team itself. A blocked bot is detected on every send (see
// src/bot/delivery-status.ts) and cleared when a message gets through again.

// ---------- bot status: active / blocked ----------

/**
 * A send to this person failed with «bot was blocked by the user» (or the
 * account is deleted). Keeps the first date, and writes one event to the card
 * so the manager sees when it happened. Returns true when this is news.
 */
export async function markBotBlocked(tgUserId: number): Promise<boolean> {
  if (!dbAvailable()) return false;
  try {
    await ensureCrmSchema();
    const rows = await sql()<{ id: string }[]>`
      UPDATE clients SET bot_blocked_at = now()
      WHERE tg_user_id = ${tgUserId} AND bot_blocked_at IS NULL
      RETURNING id`;
    for (const r of rows) {
      await addEvent(r.id, "bot_blocked", "Заблокировал бота: сообщение не доставлено").catch(
        () => {},
      );
    }
    return rows.length > 0;
  } catch {
    /* best effort — a failed mark only means we try this id again next time */
    return false;
  }
}

/** A message reached someone marked as blocked: they allowed the bot again. */
export async function markBotActive(tgUserId: number): Promise<boolean> {
  if (!dbAvailable()) return false;
  try {
    await ensureCrmSchema();
    const rows = await sql()<{ id: string }[]>`
      UPDATE clients SET bot_blocked_at = NULL
      WHERE tg_user_id = ${tgUserId} AND bot_blocked_at IS NOT NULL
      RETURNING id`;
    for (const r of rows) {
      await addEvent(r.id, "bot_unblocked", "Снова получает сообщения бота").catch(() => {});
    }
    return rows.length > 0;
  } catch {
    return false;
  }
}

/** Telegram ids currently marked as having blocked the bot. */
export async function blockedTgIds(): Promise<number[]> {
  if (!dbAvailable()) return [];
  await ensureCrmSchema();
  const rows = await sql()<{ tg_user_id: string | number }[]>`
    SELECT tg_user_id FROM clients WHERE bot_blocked_at IS NOT NULL AND tg_user_id IS NOT NULL`;
  return rows.map((r) => Number(r.tg_user_id)).filter((n) => Number.isSafeInteger(n) && n > 0);
}

// ---------- audience ----------

export const SEGMENTS = ["all", "news", "members", "no_access", "no_request", "silent"] as const;
export type Segment = (typeof SEGMENTS)[number];

export const SEGMENT_LABEL: Record<Segment, string> = {
  all: "Все, кто открывал бота или приложение",
  news: "Подписаны на новости",
  members: "С активным доступом в закрытый каталог",
  no_access: "Без доступа в закрытый каталог",
  no_request: "Ещё ни разу не оставляли заявку",
  silent: "Не заходили больше 30 дней",
};

export type Audience = { segment: Segment; city?: string };

let _ready: Promise<void> | null = null;

export function ensureBroadcastSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureClubSchema();
    await ensureCrmSchema();
    const s = sql();
    await s`ALTER TABLE clients ADD COLUMN IF NOT EXISTS broadcast_opt_out_at TIMESTAMPTZ`;
    await s`
      CREATE TABLE IF NOT EXISTS broadcasts (
        id BIGSERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_by TEXT NOT NULL DEFAULT '',
        created_by_id BIGINT,
        text TEXT NOT NULL,
        button TEXT NOT NULL DEFAULT 'none',
        segment TEXT NOT NULL DEFAULT 'all',
        city TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'queued',
        total INT NOT NULL DEFAULT 0,
        started_at TIMESTAMPTZ,
        finished_at TIMESTAMPTZ
      )`;
    await s`
      CREATE TABLE IF NOT EXISTS broadcast_recipients (
        broadcast_id BIGINT NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
        tg_user_id BIGINT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        sent_at TIMESTAMPTZ,
        PRIMARY KEY (broadcast_id, tg_user_id)
      )`;
    await s`CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_pending
      ON broadcast_recipients(broadcast_id) WHERE status = 'pending'`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** Telegram ids that may receive a broadcast to this audience, newest-seen first. */
export async function audienceIds(a: Audience = { segment: "all" }): Promise<number[]> {
  if (!dbAvailable()) return [];
  await ensureBroadcastSchema();
  const s = sql();
  const admins = adminIds();
  const seg =
    a.segment === "news"
      ? s`AND c.notify_news = true`
      : a.segment === "members"
        ? s`AND EXISTS (SELECT 1 FROM club_access ca
              WHERE ca.tg_user_id = c.tg_user_id AND ca.expires_at > now())`
        : a.segment === "no_access"
          ? s`AND NOT EXISTS (SELECT 1 FROM club_access ca
                WHERE ca.tg_user_id = c.tg_user_id AND ca.expires_at > now())`
          : a.segment === "no_request"
            ? s`AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.tg_user_id = c.tg_user_id)`
            : a.segment === "silent"
              ? s`AND c.last_seen_at < now() - interval '30 days'`
              : s``;
  const city = a.city?.trim() ? s`AND c.city = ${a.city.trim()}` : s``;
  const rows = await s<{ tg_user_id: string | number }[]>`
    SELECT c.tg_user_id FROM clients c
    WHERE c.tg_user_id IS NOT NULL
      AND c.bot_blocked_at IS NULL
      AND c.broadcast_opt_out_at IS NULL
      AND c.status <> 'blocked'
      AND NOT (c.tg_user_id = ANY(${admins.length ? admins : [0]}::bigint[]))
      ${seg} ${city}
    ORDER BY c.last_seen_at DESC`;
  const out: number[] = [];
  const seen = new Set<number>();
  for (const r of rows) {
    const n = Number(r.tg_user_id);
    if (Number.isSafeInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

/** The owner's /broadcast in the bot: everyone who may receive it. */
export const broadcastAudience = (): Promise<number[]> => audienceIds({ segment: "all" });

/** «Не присылать рассылки» under a broadcast. */
export async function optOutBroadcasts(tgUserId: number): Promise<void> {
  await ensureBroadcastSchema();
  const rows = await sql()<{ id: string }[]>`
    UPDATE clients SET broadcast_opt_out_at = now()
    WHERE tg_user_id = ${tgUserId} AND broadcast_opt_out_at IS NULL
    RETURNING id`;
  for (const r of rows)
    await addEvent(r.id, "broadcast_opt_out", "Отписался от рассылок").catch(() => {});
}

/** Who the bot base is, for the panel: reachable, blocked, opted out, never started. */
export async function botBaseCounts(): Promise<{
  active: number;
  blocked: number;
  optedOut: number;
  never: number;
}> {
  await ensureBroadcastSchema();
  const [r] = await sql()<{ active: number; blocked: number; opted: number; never: number }[]>`
    SELECT
      COUNT(*) FILTER (WHERE bot_started_at IS NOT NULL AND bot_blocked_at IS NULL
        AND broadcast_opt_out_at IS NULL)::int AS active,
      COUNT(*) FILTER (WHERE bot_blocked_at IS NOT NULL)::int AS blocked,
      COUNT(*) FILTER (WHERE broadcast_opt_out_at IS NOT NULL AND bot_blocked_at IS NULL)::int AS opted,
      COUNT(*) FILTER (WHERE bot_started_at IS NULL)::int AS never
    FROM clients WHERE tg_user_id IS NOT NULL`;
  return {
    active: r?.active ?? 0,
    blocked: r?.blocked ?? 0,
    optedOut: r?.opted ?? 0,
    never: r?.never ?? 0,
  };
}

// ---------- the queue ----------

export const BUTTONS = ["none", "catalog", "premium"] as const;
export type BroadcastButton = (typeof BUTTONS)[number];
export const TEXT_MAX = 3500;

export type BroadcastRow = {
  id: string;
  created_at: string;
  created_by: string;
  created_by_id: string | null;
  text: string;
  button: BroadcastButton;
  segment: Segment;
  city: string;
  status: "queued" | "running" | "done" | "cancelled";
  total: number;
  started_at: string | null;
  finished_at: string | null;
};

export type BroadcastSummary = BroadcastRow & {
  sent: number;
  blocked: number;
  failed: number;
  skipped: number;
  /** No private chat with the bot: the message waits in their in-app chat. */
  inApp: number;
  pending: number;
  /** Requests and paid access from recipients within 7 days after the send. */
  requests: number;
  payments: number;
};

/** Queue a broadcast: the recipients are fixed now, so the count shown is the count sent. */
export async function createBroadcast(o: {
  text: string;
  button: BroadcastButton;
  audience: Audience;
  createdBy: string;
  createdById: number;
}): Promise<{ id: string; total: number }> {
  await ensureBroadcastSchema();
  const ids = await audienceIds(o.audience);
  if (!ids.length) throw new Error("Некому отправлять: в этой аудитории нет доступных получателей");
  const s = sql();
  return await s.begin(async (tx) => {
    // One at a time: two owners pressing «Отправить» together must not queue two.
    await tx`SELECT pg_advisory_xact_lock(hashtext('broadcasts:create'))`;
    const [busy] = await tx<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM broadcasts WHERE status IN ('queued', 'running')`;
    if (busy.n > 0)
      throw new Error("Уже идёт другая рассылка: дождитесь её окончания или остановите");
    const [b] = await tx<{ id: string }[]>`
      INSERT INTO broadcasts (created_by, created_by_id, text, button, segment, city, total)
      VALUES (${o.createdBy}, ${o.createdById}, ${o.text}, ${o.button}, ${o.audience.segment},
        ${o.audience.city?.trim() ?? ""}, ${ids.length})
      RETURNING id::text`;
    await tx`
      INSERT INTO broadcast_recipients (broadcast_id, tg_user_id)
      SELECT ${b.id}::bigint, unnest(${ids}::bigint[])
      ON CONFLICT DO NOTHING`;
    return { id: b.id, total: ids.length };
  });
}

export async function cancelBroadcast(id: string): Promise<boolean> {
  await ensureBroadcastSchema();
  const rows = await sql()`
    UPDATE broadcasts SET status = 'cancelled', finished_at = now()
    WHERE id = ${id} AND status IN ('queued', 'running') RETURNING id`;
  return rows.length > 0;
}

/** Recent broadcasts with delivery numbers and what they brought. */
export async function listBroadcasts(limit = 20): Promise<BroadcastSummary[]> {
  await ensureBroadcastSchema();
  return await sql()<BroadcastSummary[]>`
    SELECT b.id::text, b.created_at, b.created_by, b.created_by_id::text, b.text, b.button,
      b.segment, b.city, b.status, b.total, b.started_at, b.finished_at,
      COALESCE(r.sent, 0)::int AS sent, COALESCE(r.blocked, 0)::int AS blocked,
      COALESCE(r.failed, 0)::int AS failed, COALESCE(r.skipped, 0)::int AS skipped,
      COALESCE(r.in_app, 0)::int AS "inApp", COALESCE(r.pending, 0)::int AS pending,
      (SELECT COUNT(DISTINCT l.id)::int FROM leads l
        JOIN broadcast_recipients br ON br.tg_user_id = l.tg_user_id
        WHERE br.broadcast_id = b.id AND br.status IN ('sent', 'in_app')
          AND l.created_at > br.sent_at AND l.created_at < br.sent_at + interval '7 days') AS requests,
      (SELECT COUNT(DISTINCT p.id)::int FROM club_payments p
        JOIN broadcast_recipients br ON br.tg_user_id = p.tg_user_id
        WHERE br.broadcast_id = b.id AND br.status IN ('sent', 'in_app') AND p.status = 'paid'
          AND p.created_at > br.sent_at AND p.created_at < br.sent_at + interval '7 days') AS payments
    FROM broadcasts b
    LEFT JOIN LATERAL (
      SELECT COUNT(*) FILTER (WHERE status = 'sent') AS sent,
        COUNT(*) FILTER (WHERE status = 'blocked') AS blocked,
        COUNT(*) FILTER (WHERE status = 'failed') AS failed,
        COUNT(*) FILTER (WHERE status = 'skipped') AS skipped,
        COUNT(*) FILTER (WHERE status = 'in_app') AS in_app,
        COUNT(*) FILTER (WHERE status = 'pending') AS pending
      FROM broadcast_recipients WHERE broadcast_id = b.id
    ) r ON true
    ORDER BY b.created_at DESC
    LIMIT ${limit}`;
}

/** The broadcast to work on now (oldest queued or running), marked running. */
export async function activeBroadcast(): Promise<BroadcastRow | null> {
  if (!dbAvailable()) return null;
  await ensureBroadcastSchema();
  const [b] = await sql()<BroadcastRow[]>`
    UPDATE broadcasts SET status = 'running', started_at = COALESCE(started_at, now())
    WHERE id = (SELECT id FROM broadcasts WHERE status IN ('queued', 'running')
      ORDER BY created_at LIMIT 1)
    RETURNING id::text, created_at, created_by, created_by_id::text, text, button, segment, city,
      status, total, started_at, finished_at`;
  return b ?? null;
}

export async function broadcastStatus(id: string): Promise<BroadcastRow["status"] | null> {
  const [b] = await sql()<{ status: BroadcastRow["status"] }[]>`
    SELECT status FROM broadcasts WHERE id = ${id}`;
  return b?.status ?? null;
}

export async function pendingRecipients(id: string, limit = 25): Promise<number[]> {
  const rows = await sql()<{ tg_user_id: string | number }[]>`
    SELECT tg_user_id FROM broadcast_recipients
    WHERE broadcast_id = ${id} AND status = 'pending'
    ORDER BY tg_user_id LIMIT ${limit}`;
  return rows.map((r) => Number(r.tg_user_id));
}

export type RecipientOutcome = "sent" | "in_app" | "blocked" | "failed" | "skipped";

export async function markRecipient(
  id: string,
  tgUserId: number,
  status: RecipientOutcome,
  error?: string,
): Promise<void> {
  await sql()`
    UPDATE broadcast_recipients
    SET status = ${status}, error = ${error?.slice(0, 300) ?? null},
      sent_at = CASE WHEN ${status} IN ('sent', 'in_app') THEN now() ELSE NULL END
    WHERE broadcast_id = ${id} AND tg_user_id = ${tgUserId}`;
}

/** No one left to send to: close it and return the final numbers. */
export async function finishBroadcast(id: string): Promise<BroadcastSummary | null> {
  await sql()`
    UPDATE broadcasts SET status = 'done', finished_at = now()
    WHERE id = ${id} AND status = 'running'`;
  return (await listBroadcasts(50)).find((b) => b.id === id) ?? null;
}

/** Cities of the people a broadcast can reach, most people first. */
export async function audienceCities(): Promise<{ city: string; n: number }[]> {
  await ensureBroadcastSchema();
  return await sql()<{ city: string; n: number }[]>`
    SELECT city, COUNT(*)::int AS n FROM clients
    WHERE tg_user_id IS NOT NULL AND bot_blocked_at IS NULL
      AND broadcast_opt_out_at IS NULL AND city <> ''
    GROUP BY city ORDER BY n DESC LIMIT 30`;
}
