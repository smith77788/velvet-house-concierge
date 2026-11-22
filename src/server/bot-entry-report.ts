import { dbAvailable, sql } from "./db";
import { ensureCrmSchema } from "./crm";
import { CHOICE_FOR_MANAGER } from "@/bot/client-choices";

/**
 * From the bot into the app, for the reports tab: of the people who started
 * the bot in the period, how many opened the Mini App and how many sent a
 * request; and how often guests tapped «✅ Подходит» under a manager's reply.
 */
export type BotEntryReport = {
  started: number;
  openedApp: number;
  requested: number;
  agreed: number;
};

export const EMPTY_BOT_ENTRY: BotEntryReport = {
  started: 0,
  openedApp: 0,
  requested: 0,
  agreed: 0,
};

export async function botEntryReport(days: number): Promise<BotEntryReport> {
  if (!dbAvailable()) return EMPTY_BOT_ENTRY;
  await ensureCrmSchema();
  const s = sql();
  const [r] = await s<{ started: number; opened: number; requested: number }[]>`
    SELECT count(*)::int AS started,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM client_events e WHERE e.client_id = c.id AND e.kind = 'app_open'))::int AS opened,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM leads l WHERE l.client_id = c.id))::int AS requested
    FROM clients c
    WHERE c.bot_started_at >= now() - make_interval(days => ${days}::int)`;
  const [a] = await s<{ n: number }[]>`
    SELECT count(*)::int AS n FROM client_messages
    WHERE direction = 'in' AND text LIKE ${`${CHOICE_FOR_MANAGER.ok}%`}
      AND created_at >= now() - make_interval(days => ${days}::int)`;
  return {
    started: r?.started ?? 0,
    openedApp: r?.opened ?? 0,
    requested: r?.requested ?? 0,
    agreed: a?.n ?? 0,
  };
}
