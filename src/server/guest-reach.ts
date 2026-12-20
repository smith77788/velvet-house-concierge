import { dbAvailable, sql } from "./db";
import { ensureCrmSchema } from "./crm";
import { ensureBotReachability, primaryBotId } from "./bot-reachability";

// Only a confirmed block of the relevant bot may suppress replies or alerts.
// The old shared clients.bot_blocked_at is intentionally not consulted.

/** Date for a confirmed block, null for no recorded block, undefined if unreadable. */
export async function leadGuestBlockObservation(
  leadId: string,
  botId = primaryBotId(),
): Promise<Date | null | undefined> {
  if (!dbAvailable() || !botId) return undefined;
  try {
    await ensureCrmSchema();
    await ensureBotReachability();
    const [row] = await sql()<{ at: Date }[]>`
      SELECT r.blocked_at AS at FROM leads l
      JOIN clients c ON c.id = l.client_id
        OR (l.tg_user_id IS NOT NULL AND c.tg_user_id = l.tg_user_id)
      JOIN bot_chat_reachability r ON r.tg_user_id = c.tg_user_id AND r.bot_id = ${botId} AND r.state = 'blocked'
      WHERE l.id = ${leadId}::uuid
      LIMIT 1`;
    return row?.at ?? null;
  } catch {
    return undefined;
  }
}

/** Legacy delivery admission is fail-open when the observation is unreadable. */
export async function leadGuestBlockedAt(
  leadId: string,
  botId = primaryBotId(),
): Promise<Date | null> {
  return (await leadGuestBlockObservation(leadId, botId)) ?? null;
}

/** When this client blocked the bot, or null. */
export async function clientBlockedAt(
  clientId: string,
  botId = primaryBotId(),
): Promise<Date | null> {
  if (!dbAvailable()) return null;
  try {
    await ensureCrmSchema();
    await ensureBotReachability();
    const [row] = await sql()<{ at: Date | null }[]>`
      SELECT r.blocked_at AS at FROM clients c JOIN bot_chat_reachability r ON r.tg_user_id = c.tg_user_id
      WHERE c.id = ${clientId}::uuid AND r.bot_id = ${botId} AND r.state = 'blocked'`;
    return row?.at ?? null;
  } catch {
    return null;
  }
}
