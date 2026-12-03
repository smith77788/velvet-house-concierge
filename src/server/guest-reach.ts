import { dbAvailable, sql } from "./db";
import { ensureCrmSchema } from "./crm";

// «Гость заблокировал бота» for a request or a conversation: the mark itself
// lives on the client card (clients.bot_blocked_at, set by every failed send
// and by Telegram's my_chat_member update, cleared when the guest writes to
// the bot again). Reminders, SLA alerts and the request buttons ask here.

/** When the guest behind this request blocked the bot, or null when they can be reached. */
export async function leadGuestBlockedAt(leadId: string): Promise<Date | null> {
  if (!dbAvailable()) return null;
  try {
    await ensureCrmSchema();
    const [row] = await sql()<{ at: Date }[]>`
      SELECT c.bot_blocked_at AS at FROM leads l
      JOIN clients c ON c.id = l.client_id
        OR (l.tg_user_id IS NOT NULL AND c.tg_user_id = l.tg_user_id)
      WHERE l.id = ${leadId}::uuid AND c.bot_blocked_at IS NOT NULL
      LIMIT 1`;
    return row?.at ?? null;
  } catch {
    return null;
  }
}

/** When this client blocked the bot, or null. */
export async function clientBlockedAt(clientId: string): Promise<Date | null> {
  if (!dbAvailable()) return null;
  try {
    await ensureCrmSchema();
    const [row] = await sql()<{ at: Date | null }[]>`
      SELECT bot_blocked_at AS at FROM clients WHERE id = ${clientId}::uuid`;
    return row?.at ?? null;
  } catch {
    return null;
  }
}
