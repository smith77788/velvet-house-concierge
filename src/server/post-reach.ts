import { dbAvailable, ensureSchema, sql } from "./db";
import { CHANNEL_POSTS } from "@/lib/channel-post-copy";

// Per-post reach for the ready-made inline posts: how many times each post was
// shared into a chat and how many guests opened the app from it. This is a
// small, self-contained log — separate from the owner's main analytics (the
// `events` table) and the marketing source attribution — so the posts tool can
// show, next to each post, which ones actually bring people in.
//
// Privacy by design, like the rest of the analytics: no guest id, no text, only
// which post and which action, with a timestamp.

export const POST_REACH_ACTIONS = ["share", "open"] as const;
export type PostReachAction = (typeof POST_REACH_ACTIONS)[number];

const KNOWN_KEYS = new Set(CHANNEL_POSTS.map((p) => p.key));

let _ready: Promise<void> | null = null;
function ensurePostReachSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS post_reach (
        id BIGSERIAL PRIMARY KEY,
        post_key TEXT NOT NULL,
        action TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_post_reach_key ON post_reach(post_key, created_at DESC)`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** Record that a known post was shared or opened. Unknown keys are ignored. */
export async function recordPostReach(postKey: string, action: PostReachAction): Promise<void> {
  if (!KNOWN_KEYS.has(postKey) || !POST_REACH_ACTIONS.includes(action)) return;
  if (!dbAvailable()) return;
  try {
    await ensurePostReachSchema();
    await sql()`INSERT INTO post_reach (post_key, action) VALUES (${postKey}, ${action})`;
  } catch (e) {
    console.error("[post-reach] record failed:", e);
  }
}

export type PostReachRow = { postKey: string; shares: number; opens: number };

/** Shares and opens per post over the last `days` days, busiest first. */
export async function postReachStats(days = 30): Promise<PostReachRow[]> {
  if (!dbAvailable()) return [];
  try {
    await ensurePostReachSchema();
    const d = Math.max(1, Math.min(365, Math.round(days)));
    const rows = await sql()<{ post_key: string; shares: number; opens: number }[]>`
      SELECT post_key,
        COUNT(*) FILTER (WHERE action = 'share')::int AS shares,
        COUNT(*) FILTER (WHERE action = 'open')::int AS opens
      FROM post_reach
      WHERE created_at > now() - make_interval(days => ${d})
      GROUP BY post_key`;
    return rows
      .map((r) => ({ postKey: r.post_key, shares: r.shares, opens: r.opens }))
      .sort((a, b) => b.opens - a.opens || b.shares - a.shares);
  } catch (e) {
    console.error("[post-reach] stats failed:", e);
    return [];
  }
}

/** Older rows are not needed once they fall outside the reporting window. */
export async function purgeOldPostReach(days = 120): Promise<void> {
  if (!dbAvailable()) return;
  await ensurePostReachSchema();
  await sql()`DELETE FROM post_reach WHERE created_at < now() - make_interval(days => ${days}::int)`;
}
