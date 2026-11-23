import { dbAvailable, ensureSchema, sql } from "./db";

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
};

let _ready: Promise<void> | null = null;
function ensureScheduledPostsSchema(): Promise<void> {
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
      ${adminId}, ${post.channel}, ${post.photoFileId}, ${post.caption.slice(0, 1024)},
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
 * Atomically claim the next due post: mark it 'sent' and hand it back, so two
 * ticks (or two server processes) never publish the same post. If the actual
 * send then fails, the caller calls markFailed to surface it. Returns null when
 * nothing is due.
 */
export async function claimDuePost(): Promise<ScheduledPost | null> {
  await ensureScheduledPostsSchema();
  const [row] = await sql()<Row[]>`
    UPDATE scheduled_posts SET status = 'sent', sent_at = now()
    WHERE id = (
      SELECT id FROM scheduled_posts
      WHERE status = 'pending' AND publish_at <= now()
      ORDER BY publish_at ASC LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *`;
  return row ? toPost(row) : null;
}

export async function markFailed(id: number): Promise<void> {
  await ensureScheduledPostsSchema();
  await sql()`UPDATE scheduled_posts SET status = 'failed' WHERE id = ${id}`;
}
