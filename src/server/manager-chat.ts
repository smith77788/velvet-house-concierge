import { sql } from "./db";
import { ensureCrmSchema, type ClientMessage } from "./crm";

export type ManagerMessage = ClientMessage & { read: boolean };
export type ManagerChatSummary = {
  unread: number;
  lastMessage: Pick<
    ClientMessage,
    "id" | "direction" | "text" | "media" | "created_at" | "delivered"
  > | null;
};

/** Reading the inbox never marks the conversation as read. */
export async function managerChatSummary(clientId: string): Promise<ManagerChatSummary> {
  await ensureCrmSchema();
  const s = sql();
  const [counts, latest] = await Promise.all([
    s<{ unread: number }[]>`SELECT COUNT(*)::int AS unread FROM client_messages
      WHERE client_id = ${clientId} AND direction = 'out' AND client_read_at IS NULL`,
    s<NonNullable<ManagerChatSummary["lastMessage"]>[]>`
      SELECT id::text, direction, left(text, 240) AS text, media, created_at, delivered
      FROM client_messages WHERE client_id = ${clientId} ORDER BY client_messages.id DESC LIMIT 1`,
  ]);
  return { unread: counts[0]?.unread ?? 0, lastMessage: latest[0] ?? null };
}

export async function managerChatMessages(clientId: string, before: string | null = null) {
  await ensureCrmSchema();
  const messages = await sql()<ManagerMessage[]>`
    SELECT id::text, direction, text, media, author, delivered, created_at,
      (client_read_at IS NOT NULL) AS read
    FROM client_messages WHERE client_id = ${clientId}
      AND (${before}::bigint IS NULL OR id < ${before}::bigint)
    -- Qualified: a bare "id" would sort by the id::text output column (10 < 9).
    ORDER BY client_messages.id DESC LIMIT 51`;
  return { messages: messages.slice(0, 50).reverse(), hasMore: messages.length > 50 };
}

/** Acknowledge only the messages rendered by this client, never newer arrivals.
 * The manager's existing read_at clock belongs to the other direction. */
export async function markManagerChatRead(clientId: string, messageIds: string[]) {
  if (!messageIds.length) return;
  await ensureCrmSchema();
  const s = sql();
  await s`UPDATE client_messages SET client_read_at = now()
    WHERE client_id = ${clientId} AND direction = 'out'
      AND client_read_at IS NULL AND id IN ${s(messageIds)}`;
}
