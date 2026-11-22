import { ensureSchema, sql, dbAvailable } from "./db";

// Saved posts, like @PostBot: an admin builds a post (picture + caption +
// buttons), saves it and gets a short code. Sending «@<bot> <code>» in any chat
// offers that exact post to send on — the picture travels as a Telegram file_id
// (no public URL needed, works for an uploaded or AI photo too). Codes belong
// to the admin who made them; only that admin sees them in inline.

export type SavedButton = { text: string; url: string };

export type SavedPost = {
  code: string;
  adminId: number;
  /** Telegram file_id of the post picture (any chat of this bot can resend it). */
  photoFileId: string;
  /** HTML caption (Telegram parse_mode HTML, ≤ 1024). */
  caption: string;
  /** The call-to-action buttons, row by row. */
  buttons: SavedButton[][];
  label: string;
  createdAt: string;
};

export const SAVED_CODE_RE = /^[a-hjkmnp-z2-9]{7}$/;
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no look-alikes (0/o/1/l/i)

function newCode(): string {
  let s = "";
  for (let i = 0; i < 7; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

let _ready: Promise<void> | null = null;
function ensureSavedPostsSchema(): Promise<void> {
  if (!_ready) {
    _ready = (async () => {
      await ensureSchema();
      await sql()`
        CREATE TABLE IF NOT EXISTS saved_posts (
          code TEXT PRIMARY KEY,
          admin_tg_id BIGINT NOT NULL,
          photo_file_id TEXT NOT NULL,
          caption TEXT NOT NULL,
          buttons JSONB NOT NULL DEFAULT '[]'::jsonb,
          label TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await sql()`CREATE INDEX IF NOT EXISTS idx_saved_posts_admin ON saved_posts(admin_tg_id)`;
    })().catch((e) => {
      _ready = null;
      throw e;
    });
  }
  return _ready;
}

type Row = {
  code: string;
  admin_tg_id: string | number;
  photo_file_id: string;
  caption: string;
  buttons: SavedButton[][];
  label: string;
  created_at: string | Date;
};

const toPost = (r: Row): SavedPost => ({
  code: r.code,
  adminId: Number(r.admin_tg_id),
  photoFileId: r.photo_file_id,
  caption: r.caption,
  buttons: Array.isArray(r.buttons) ? r.buttons : [],
  label: r.label ?? "",
  createdAt: new Date(r.created_at).toISOString(),
});

/** Store a post for an admin and return its fresh code. */
export async function savePost(
  adminId: number,
  post: { photoFileId: string; caption: string; buttons: SavedButton[][]; label?: string },
): Promise<string> {
  await ensureSavedPostsSchema();
  const s = sql();
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = newCode();
    const done = await s`
      INSERT INTO saved_posts (code, admin_tg_id, photo_file_id, caption, buttons, label)
      VALUES (
        ${code}, ${adminId}, ${post.photoFileId}, ${post.caption.slice(0, 1024)},
        ${s.json((post.buttons ?? []) as never)}::jsonb, ${(post.label ?? "").slice(0, 80)}
      )
      ON CONFLICT (code) DO NOTHING
      RETURNING code`.catch(() => []);
    if (done.length) return code;
  }
  throw new Error("could not allocate a saved-post code");
}

/** A saved post by its code, or null. */
export async function getSavedPost(code: string): Promise<SavedPost | null> {
  if (!dbAvailable() || !SAVED_CODE_RE.test(code)) return null;
  await ensureSavedPostsSchema();
  const [row] = await sql()<Row[]>`SELECT * FROM saved_posts WHERE code = ${code} LIMIT 1`;
  return row ? toPost(row) : null;
}

/** An admin's saved posts, newest first. */
export async function listSavedPosts(adminId: number, limit = 20): Promise<SavedPost[]> {
  if (!dbAvailable()) return [];
  await ensureSavedPostsSchema();
  const rows = await sql()<Row[]>`
    SELECT * FROM saved_posts WHERE admin_tg_id = ${adminId}
    ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map(toPost);
}

/** Delete one of an admin's saved posts. Returns true when a row was removed. */
export async function deleteSavedPost(adminId: number, code: string): Promise<boolean> {
  if (!dbAvailable() || !SAVED_CODE_RE.test(code)) return false;
  await ensureSavedPostsSchema();
  const done = await sql()`
    DELETE FROM saved_posts WHERE code = ${code} AND admin_tg_id = ${adminId} RETURNING code`;
  return done.length > 0;
}
