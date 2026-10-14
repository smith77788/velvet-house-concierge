import { dbAvailable, ensureSchema, sql } from "./db";

// Durable copy of the bot's profile-intake drafts (the preview card's state).
// The bot keeps drafts in memory; every deploy restarts the process, and without
// this table each button on a card sent before the restart answered "draft
// expired". Drafts are small JSON blobs and expire after a day.

const TTL_HOURS = 24;
let tableReady: Promise<void> | null = null;

function ensureTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await ensureSchema();
      const s = sql();
      await s`
        CREATE TABLE IF NOT EXISTS intake_drafts (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;
      await s`DELETE FROM intake_drafts WHERE updated_at < now() - make_interval(hours => ${TTL_HOURS})`;
    })().catch((e) => {
      tableReady = null;
      throw e;
    });
  }
  return tableReady;
}

export async function saveIntakeDraft(id: string, data: unknown): Promise<void> {
  if (!dbAvailable()) return;
  await ensureTable();
  const s = sql();
  await s`
    INSERT INTO intake_drafts (id, data, updated_at)
    VALUES (${id}, ${s.json(data as Parameters<typeof s.json>[0])}, now())
    ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`;
}

export async function loadIntakeDraft<T>(id: string): Promise<T | null> {
  if (!dbAvailable()) return null;
  await ensureTable();
  const s = sql();
  const [row] = await s<{ data: T }[]>`
    SELECT data FROM intake_drafts
    WHERE id = ${id} AND updated_at > now() - make_interval(hours => ${TTL_HOURS})
    LIMIT 1`;
  return row?.data ?? null;
}

export async function deleteIntakeDraft(id: string): Promise<void> {
  if (!dbAvailable()) return;
  await ensureTable();
  await sql()`DELETE FROM intake_drafts WHERE id = ${id}`;
}
