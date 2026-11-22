import { dbAvailable, sql } from "./db";
import { ensureCrmSchema } from "./crm";

// The quiet after a quote. A manager answered — named a rate, offered a date —
// and the guest said nothing. The request stays open, nobody writes again, and
// the money leaves with the guest. Managers are nudged when a guest waits; the
// other direction had nothing at all.
//
// Once per request, a day later and during guest hours, the bot asks one short
// question with the usual one-tap answers. Only a real manager's answer counts
// as the last word, so the bot never follows up on its own messages.

export const SILENT_AFTER_HOURS = 24;
/** Nothing older than this: a deploy must not write to an old backlog. */
export const SILENT_WINDOW_DAYS = 7;

export type SilentGuest = {
  leadId: string;
  clientId: string;
  tgUserId: number;
  profileName: string | null;
  city: string | null;
  locale: string | null;
};

/**
 * Open requests whose conversation ends with a manager's answer that is at
 * least `hours` old. Claiming is left to the caller (lead_reminders).
 */
export async function silentGuests(hours = SILENT_AFTER_HOURS, limit = 30): Promise<SilentGuest[]> {
  if (!dbAvailable()) return [];
  await ensureCrmSchema();
  const s = sql();
  return await s<SilentGuest[]>`
    WITH last AS (
      SELECT DISTINCT ON (client_id)
        client_id, direction, author, delivered, created_at
      FROM client_messages
      WHERE created_at > now() - make_interval(days => ${SILENT_WINDOW_DAYS * 2}::int)
      ORDER BY client_id, created_at DESC, id DESC
    )
    SELECT l.id AS "leadId", l.client_id AS "clientId", l.tg_user_id::bigint AS "tgUserId",
      l.profile_name AS "profileName", l.city, l.locale
    FROM leads l
    JOIN last x ON x.client_id = l.client_id
    JOIN clients c ON c.id = l.client_id
    WHERE l.status IN ('new', 'in_progress')
      AND l.tg_user_id IS NOT NULL
      AND c.bot_blocked_at IS NULL
      AND x.direction = 'out'
      AND x.delivered
      AND x.author IS NOT NULL
      AND x.author NOT IN ('бот', 'CRM', 'система')
      AND x.created_at <= now() - make_interval(hours => ${hours}::int)
      AND x.created_at > now() - make_interval(days => ${SILENT_WINDOW_DAYS}::int)
      AND NOT EXISTS (
        SELECT 1 FROM lead_reminders r WHERE r.lead_id = l.id AND r.kind = 'silent')
    ORDER BY x.created_at
    LIMIT ${limit}`;
}
