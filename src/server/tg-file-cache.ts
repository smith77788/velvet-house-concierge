import { dbAvailable, ensureSchema, sql } from "./db";

// Telegram hands back a reusable file_id the first time a picture is sent by
// URL. The bot's decorative section and admin images used to keep those ids
// only in memory, so after every deploy the first guest to open each section
// waited while Telegram downloaded the picture from our server again. This
// small table keeps the ids across restarts. Keys are "<bot id>:<image url>",
// so a new image version (or another bot / domain) simply gets a new entry.
// Best effort throughout: without a DB, or if a query fails, it behaves like
// the old in-memory cache and sending by URL still works.

const MAX_ENTRIES = 500;
const mem = new Map<string, string>();
let loaded: Promise<void> | null = null;

let _ready: Promise<void> | null = null;
function ensureFileCacheSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS tg_file_cache (
        cache_key TEXT PRIMARY KEY,
        file_id TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** Load stored ids once per process; a failure leaves the memory cache empty. */
function warm(): Promise<void> {
  loaded ??= (async () => {
    if (!dbAvailable()) return;
    try {
      await ensureFileCacheSchema();
      const rows = await sql()<{ cache_key: string; file_id: string }[]>`
        SELECT cache_key, file_id FROM tg_file_cache
        ORDER BY updated_at DESC LIMIT ${MAX_ENTRIES}`;
      for (const r of rows.reverse()) if (!mem.has(r.cache_key)) mem.set(r.cache_key, r.file_id);
    } catch (e) {
      console.warn("[tg-file-cache] load failed:", e);
    }
  })();
  return loaded;
}

/** The stored file_id for a key, or undefined (send by URL then). */
export async function cachedFileId(key: string): Promise<string | undefined> {
  await warm();
  return mem.get(key);
}

/** Remember the file_id Telegram returned for a key. */
export function rememberFileId(key: string, fileId: string): void {
  if (mem.get(key) === fileId) return;
  mem.delete(key);
  mem.set(key, fileId);
  if (mem.size > MAX_ENTRIES) mem.delete(mem.keys().next().value!);
  if (!dbAvailable()) return;
  void ensureFileCacheSchema()
    .then(
      () => sql()`
        INSERT INTO tg_file_cache (cache_key, file_id) VALUES (${key}, ${fileId})
        ON CONFLICT (cache_key) DO UPDATE SET file_id = EXCLUDED.file_id, updated_at = now()`,
    )
    .catch((e) => console.warn("[tg-file-cache] save failed:", e));
}

/** Forget a key whose file_id Telegram no longer accepts. */
export function forgetFileId(key: string): void {
  if (!mem.delete(key) || !dbAvailable()) return;
  void ensureFileCacheSchema()
    .then(() => sql()`DELETE FROM tg_file_cache WHERE cache_key = ${key}`)
    .catch((e) => console.warn("[tg-file-cache] delete failed:", e));
}

/** Tests only: drop the in-memory state so the next lookup reloads. */
export function resetFileIdCacheForTests(): void {
  mem.clear();
  loaded = null;
  _ready = null;
}
