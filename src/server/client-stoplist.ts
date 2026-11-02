import { dbAvailable, ensureSchema, sql } from "./db";
import { escapeHtml } from "./html";
import { isBannedId } from "./telegram-auth";

// The agency's stop list of clients: someone who did not show up, was rude or
// unsafe with a model, tried to pay with a fake receipt or harassed staff. A
// model can block a client only in her own chat; the agency needs one decision
// that holds everywhere:
// • every new request from that person reaches managers with a red warning on
//   top of the card (the request is not refused silently: a mistake can be
//   seen and undone);
// • chats with models don't open and profile contacts stay hidden, so models
//   are not exposed to that person again.
// The guest is never told they are on the list.

export type StoplistEntry = {
  userId: number;
  reason: string;
  addedBy: string | null;
  createdAt: Date;
};

let _schema: Promise<void> | null = null;

function ensureStoplistSchema(): Promise<void> {
  if (!_schema) {
    _schema = (async () => {
      await ensureSchema();
      await sql()`
        CREATE TABLE IF NOT EXISTS client_stoplist (
          tg_user_id BIGINT PRIMARY KEY,
          reason TEXT NOT NULL,
          added_by TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

type Row = { tg_user_id: string; reason: string; added_by: string | null; created_at: Date };

const toEntry = (r: Row): StoplistEntry => ({
  userId: Number(r.tg_user_id),
  reason: r.reason,
  addedBy: r.added_by,
  createdAt: new Date(r.created_at),
});

/** Put a client on the list (or update the reason). */
export async function addToStoplist(
  userId: number,
  reason: string,
  addedBy: string | null,
): Promise<StoplistEntry> {
  await ensureStoplistSchema();
  const [row] = await sql()<Row[]>`
    INSERT INTO client_stoplist (tg_user_id, reason, added_by)
    VALUES (${userId}, ${reason.trim().slice(0, 300)}, ${addedBy?.slice(0, 120) ?? null})
    ON CONFLICT (tg_user_id) DO UPDATE
      SET reason = EXCLUDED.reason, added_by = EXCLUDED.added_by, created_at = now()
    RETURNING tg_user_id, reason, added_by, created_at`;
  return toEntry(row);
}

export async function removeFromStoplist(userId: number): Promise<boolean> {
  await ensureStoplistSchema();
  const rows = await sql()`DELETE FROM client_stoplist WHERE tg_user_id = ${userId} RETURNING 1`;
  return rows.length > 0;
}

export async function listStoplist(limit = 30): Promise<StoplistEntry[]> {
  await ensureStoplistSchema();
  const rows = await sql()<Row[]>`
    SELECT tg_user_id, reason, added_by, created_at FROM client_stoplist
    ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map(toEntry);
}

/** The entry for this person, or null. Never throws: a broken table blocks nobody. */
export async function stoplistEntry(userId?: number | null): Promise<StoplistEntry | null> {
  if (!userId) return null;
  // A fully blocked guest (client-ban.ts) is held at every door of the stop
  // list too: model chats, contacts, join requests, passes.
  const banned: StoplistEntry | null = isBannedId(userId)
    ? { userId, reason: "заблокирован полностью", addedBy: null, createdAt: new Date() }
    : null;
  if (!dbAvailable()) return banned;
  try {
    await ensureStoplistSchema();
    const [row] = await sql()<Row[]>`
      SELECT tg_user_id, reason, added_by, created_at FROM client_stoplist
      WHERE tg_user_id = ${userId}`;
    return row ? toEntry(row) : banned;
  } catch (e) {
    console.warn("[stoplist] lookup failed:", (e as Error).message);
    return banned;
  }
}

export const onStoplist = async (userId?: number | null) => !!(await stoplistEntry(userId));

/** The red line for the top of a manager's card (HTML). */
export function stoplistBadge(e: StoplistEntry): string {
  const when = e.createdAt.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" });
  return (
    `⛔️ <b>Клиент в стоп-листе агентства</b>: ${escapeHtml(e.reason)}` +
    ` (${when}${e.addedBy ? `, ${escapeHtml(e.addedBy)}` : ""}). ` +
    "Чаты с моделями и контакты для него закрыты."
  );
}
