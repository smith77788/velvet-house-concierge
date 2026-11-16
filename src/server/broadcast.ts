import { dbAvailable, sql } from "./db";
import { ensureCrmSchema } from "./crm";

// Audience for an owner's broadcast: everyone who uses the bot and has not
// turned notifications off (notify_status) and is not already known to have
// blocked the bot. One message is copied to each (see src/bot/broadcast.ts).

/** Telegram ids opted in to bot messages, newest-seen first, de-duplicated. */
export async function broadcastAudience(): Promise<number[]> {
  if (!dbAvailable()) return [];
  await ensureCrmSchema();
  const rows = await sql()<{ tg_user_id: string | number }[]>`
    SELECT tg_user_id FROM clients
    WHERE tg_user_id IS NOT NULL AND notify_status = true AND bot_blocked_at IS NULL
    ORDER BY last_seen_at DESC`;
  const out: number[] = [];
  const seen = new Set<number>();
  for (const r of rows) {
    const n = Number(r.tg_user_id);
    if (Number.isSafeInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

/** Best-effort: remember a user blocked the bot, so later broadcasts skip them. */
export async function markBotBlocked(tgUserId: number): Promise<void> {
  if (!dbAvailable()) return;
  try {
    await sql()`UPDATE clients SET bot_blocked_at = now() WHERE tg_user_id = ${tgUserId}`;
  } catch {
    /* best effort — a failed mark only means we try this id again next time */
  }
}
