import { dbAvailable, ensureSchema, sql } from "./db";
import { channelChatId } from "./channel";
import { AUTOPOST_MAX_LATENESS_MINUTES, AUTOPOST_MIN_GAP_MINUTES } from "@/lib/autopost-cadence";

// Scheduled channel posts: an admin builds a post exactly as for an immediate
// publish, then picks a time instead of publishing now. A background job
// (startScheduledPosts) publishes each one when its time comes. The picture
// travels as a Telegram file_id, so no public URL is needed and an uploaded or
// AI image works too — the same way saved posts do.

export type ScheduledButton = { text: string; url: string };

export type ScheduledPost = {
  id: number;
  adminId: number;
  /** The channel as stored in settings at scheduling time (id or @username). */
  channel: string;
  photoFileId: string;
  caption: string;
  buttons: ScheduledButton[][];
  label: string;
  publishAt: string;
  status: "pending" | "sent" | "failed" | "canceled";
  /** Earlier publish tries that hit a temporary Telegram/network error. */
  attempts: number;
  skipReason?: "late" | "spacing" | null;
};

let _ready: Promise<void> | null = null;
export function ensureScheduledPostsSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS scheduled_posts (
        id BIGSERIAL PRIMARY KEY,
        admin_tg_id BIGINT NOT NULL,
        channel TEXT NOT NULL,
        photo_file_id TEXT NOT NULL,
        caption TEXT NOT NULL,
        buttons JSONB NOT NULL DEFAULT '[]'::jsonb,
        label TEXT NOT NULL DEFAULT '',
        publish_at TIMESTAMPTZ NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        sent_at TIMESTAMPTZ
      )
    `;
    await s`
      CREATE INDEX IF NOT EXISTS idx_scheduled_posts_due
        ON scheduled_posts(publish_at) WHERE status = 'pending'`;
    await s`CREATE INDEX IF NOT EXISTS idx_scheduled_posts_admin ON scheduled_posts(admin_tg_id)`;
    await s`ALTER TABLE scheduled_posts ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0`;
    await s`ALTER TABLE scheduled_posts ADD COLUMN IF NOT EXISTS skip_reason TEXT`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

type Row = {
  id: string | number;
  admin_tg_id: string | number;
  channel: string;
  photo_file_id: string;
  caption: string;
  buttons: ScheduledButton[][];
  label: string;
  publish_at: string | Date;
  status: ScheduledPost["status"];
  attempts?: number | null;
  skip_reason?: ScheduledPost["skipReason"];
};

const toPost = (r: Row): ScheduledPost => ({
  id: Number(r.id),
  adminId: Number(r.admin_tg_id),
  channel: r.channel,
  photoFileId: r.photo_file_id,
  caption: r.caption,
  buttons: Array.isArray(r.buttons) ? r.buttons : [],
  label: r.label ?? "",
  publishAt: new Date(r.publish_at).toISOString(),
  status: r.status,
  attempts: Number(r.attempts ?? 0),
  skipReason: r.skip_reason ?? null,
});

/** Store a post to publish later. Returns its id. */
export async function schedulePost(
  adminId: number,
  post: {
    channel: string;
    photoFileId: string;
    caption: string;
    buttons: ScheduledButton[][];
    label?: string;
    publishAt: Date;
  },
): Promise<number> {
  await ensureScheduledPostsSchema();
  const s = sql();
  const [row] = await s<{ id: string | number }[]>`
    INSERT INTO scheduled_posts (admin_tg_id, channel, photo_file_id, caption, buttons, label, publish_at)
    VALUES (
      ${adminId}, ${channelChatId(post.channel)?.toLowerCase() ?? post.channel}, ${post.photoFileId}, ${post.caption.slice(0, 1024)},
      ${s.json((post.buttons ?? []) as never)}::jsonb, ${(post.label ?? "").slice(0, 80)},
      ${post.publishAt.toISOString()}
    )
    RETURNING id`;
  return Number(row!.id);
}

/** An admin's still-pending scheduled posts, soonest first. */
export async function listScheduledPosts(adminId: number, limit = 20): Promise<ScheduledPost[]> {
  if (!dbAvailable()) return [];
  await ensureScheduledPostsSchema();
  const rows = await sql()<Row[]>`
    SELECT * FROM scheduled_posts
    WHERE admin_tg_id = ${adminId} AND status = 'pending'
    ORDER BY publish_at ASC LIMIT ${limit}`;
  return rows.map(toPost);
}

/** Cancel one of an admin's pending posts. Returns true when one was canceled. */
export async function cancelScheduledPost(adminId: number, id: number): Promise<boolean> {
  if (!dbAvailable() || !Number.isFinite(id)) return false;
  await ensureScheduledPostsSchema();
  const done = await sql()`
    UPDATE scheduled_posts SET status = 'canceled'
    WHERE id = ${id} AND admin_tg_id = ${adminId} AND status = 'pending'
    RETURNING id`;
  return done.length > 0;
}

/**
 * Claim one due post, or cancel an unsafe autopilot slot. A transaction lock
 * makes the channel spacing check atomic even across concurrent callers.
 * 'sent' reserves the slot before the external API call; markPublished records
 * its actual completion. This cannot guarantee exactly-once network delivery.
 */
export async function claimDuePost(channelOverride?: string | null): Promise<ScheduledPost | null> {
  await ensureScheduledPostsSchema();
  return sql().begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('scheduled-posts:claim', 173))`;
    const [post] = await tx<(Row & { late: boolean })[]>`
      SELECT *, publish_at < clock_timestamp() - make_interval(mins => ${AUTOPOST_MAX_LATENESS_MINUTES}) AS late
      FROM scheduled_posts
      WHERE status = 'pending' AND publish_at <= now()
      ORDER BY publish_at ASC, id ASC LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!post) return null;
    const channel = (
      channelChatId(channelOverride) ??
      channelChatId(post.channel) ??
      post.channel
    ).toLowerCase();
    let reason: ScheduledPost["skipReason"] = null;
    // Both automatic and owner-approved autopilot drafts carry this existing
    // marker. It also protects posts queued before this release.
    if (post.label.startsWith("ИИ ·")) {
      if (post.late) reason = "late";
      else {
        const recent = await tx<{ channel: string }[]>`
          SELECT DISTINCT channel FROM scheduled_posts
          WHERE status = 'sent' AND sent_at > clock_timestamp() - make_interval(mins => ${AUTOPOST_MIN_GAP_MINUTES})`;
        if (recent.some((r) => (channelChatId(r.channel) ?? r.channel).toLowerCase() === channel))
          reason = "spacing";
      }
    }
    const [row] = await tx<Row[]>`
      UPDATE scheduled_posts SET status = ${reason ? "canceled" : "sent"},
        sent_at = CASE WHEN ${reason !== null} THEN NULL ELSE clock_timestamp() END,
        channel = ${channel}, skip_reason = ${reason}
      WHERE id = ${post.id} RETURNING *`;
    return toPost(row);
  });
}

/** Call only after Telegram confirms delivery; never requeue if this write fails. */
export async function markPublished(id: number): Promise<void> {
  await sql()`UPDATE scheduled_posts SET sent_at = clock_timestamp() WHERE id = ${id} AND status = 'sent'`;
}

/** Most publish tries for one post before a temporary error counts as final. */
export const MAX_PUBLISH_ATTEMPTS = 5;

/**
 * Put a claimed post back in the queue after a temporary error (Telegram flood
 * limit, 5xx, network), to be tried again in `delaySec`. Returns false when it
 * has used up its tries — the caller then treats the failure as final.
 */
export async function retryLater(id: number, delaySec: number): Promise<boolean> {
  await ensureScheduledPostsSchema();
  const wait = Math.max(30, Math.min(3600, Math.round(delaySec)));
  const done = await sql()`
    UPDATE scheduled_posts
    SET status = 'pending', sent_at = NULL, attempts = attempts + 1,
        publish_at = now() + make_interval(secs => ${wait}::int)
    WHERE id = ${id} AND attempts + 1 < ${MAX_PUBLISH_ATTEMPTS}
    RETURNING id`;
  return done.length > 0;
}

export async function markFailed(id: number): Promise<void> {
  await ensureScheduledPostsSchema();
  await sql()`UPDATE scheduled_posts SET status = 'failed' WHERE id = ${id}`;
}

/** Finished posts (sent, failed, canceled) are history once old enough. */
export async function purgeOldScheduledPosts(days = 90): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureScheduledPostsSchema();
  const done = await sql()`
    DELETE FROM scheduled_posts
    WHERE status <> 'pending'
      AND COALESCE(sent_at, publish_at) < now() - make_interval(days => ${days}::int)
    RETURNING id`;
  return done.length;
}
