import { dbAvailable, sql } from "./db";
import { ensureCrmSchema } from "./crm";
import { SendError } from "./send-retry";
import { botIdFromToken, deliveryFailureOf, type DeliveryFailure } from "@/lib/bot-reachability";

export const primaryBotId = () => botIdFromToken(process.env.BOT_TOKEN);
export type BotReachState = "active" | "blocked" | "chat_not_found" | "deactivated";
let ready: Promise<void> | null = null;
export function ensureBotReachability(): Promise<void> {
  ready ??= (async () => {
    await ensureCrmSchema();
    await sql()`CREATE TABLE IF NOT EXISTS bot_chat_reachability (
      bot_id BIGINT NOT NULL, tg_user_id BIGINT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('active', 'blocked', 'chat_not_found', 'deactivated')),
      observed_at TIMESTAMPTZ NOT NULL, blocked_at TIMESTAMPTZ,
      source TEXT NOT NULL,
      PRIMARY KEY (bot_id, tg_user_id)
    )`;
    // Legacy clients.bot_blocked_at has no bot identity or reliable evidence:
    // never import it as a confirmed block for any bot.
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

export async function observeBotReachability(
  botId: number | null,
  userId: number,
  state: BotReachState,
  source: string,
  at = new Date(),
  attemptStartedAt: Date | null = null,
  preserveBlockOnTie = false,
): Promise<boolean> {
  if (!dbAvailable() || !botId || userId <= 0) return false;
  await ensureBotReachability();
  return sql().begin(async (tx) => {
    const rows = await tx`INSERT INTO bot_chat_reachability
      (bot_id, tg_user_id, state, observed_at, blocked_at, source)
      VALUES (${botId}, ${userId}, ${state}, ${at}, ${state === "blocked" ? at : null}, ${source})
      ON CONFLICT (bot_id, tg_user_id) DO UPDATE SET
        state = EXCLUDED.state, observed_at = EXCLUDED.observed_at, source = EXCLUDED.source,
        blocked_at = CASE WHEN EXCLUDED.state = 'blocked'
          THEN COALESCE(bot_chat_reachability.blocked_at, EXCLUDED.blocked_at) ELSE NULL END
      WHERE bot_chat_reachability.observed_at <= EXCLUDED.observed_at
        AND (CAST(${attemptStartedAt} AS TIMESTAMPTZ) IS NULL
          OR bot_chat_reachability.observed_at < CAST(${attemptStartedAt} AS TIMESTAMPTZ))
        AND NOT (bot_chat_reachability.state = 'blocked' AND EXCLUDED.state IN ('chat_not_found', 'deactivated'))
        AND NOT (${preserveBlockOnTie} AND bot_chat_reachability.state = 'blocked'
          AND bot_chat_reachability.observed_at = EXCLUDED.observed_at)
      RETURNING state`;
    // Compatibility display for the primary bot only. Mirrors cannot change it.
    if (rows.length && botId === primaryBotId())
      await tx`UPDATE clients SET bot_blocked_at = (
        SELECT blocked_at FROM bot_chat_reachability WHERE bot_id = ${botId} AND tg_user_id = ${userId}
      ) WHERE tg_user_id = ${userId}`;
    return rows.length > 0;
  });
}

export async function botBlockedAt(userId: number, botId = primaryBotId()): Promise<Date | null> {
  if (!dbAvailable() || !botId) return null;
  // Reachability is an optimisation for avoiding known-dead deliveries. A
  // missing or temporarily unavailable optional table must not turn a
  // Telegram send into a hard failure, so notifications fail open here.
  try {
    await ensureBotReachability();
    const [row] = await sql()<
      { blocked_at: Date | null }[]
    >`SELECT blocked_at FROM bot_chat_reachability
      WHERE bot_id = ${botId} AND tg_user_id = ${userId} AND state = 'blocked'`;
    return row?.blocked_at ?? null;
  } catch (e) {
    console.warn("[reachability] block lookup skipped:", (e as Error).message);
    return null;
  }
}

export class ConfirmedBotBlock extends SendError {
  readonly deliveryFailure = "blocked" as const;
  constructor() {
    super("Confirmed block of this bot", 403, undefined, "Forbidden: bot was blocked by the user");
  }
}

/** No content, username, token or contact data is written to the delivery log. */
export function logReplyDelivery(
  botId: number,
  userId: number | null,
  route: string,
  attempted: boolean,
  result: string,
  clientId?: string,
) {
  console.info(
    "[reply.delivery]",
    JSON.stringify({ botId, userId, clientId, route, attempted, result }),
  );
}

export async function observeDeliveryFailure(
  botId: number | null,
  userId: number,
  error: unknown,
  attemptStartedAt: Date | null = null,
) {
  const kind = deliveryFailureOf(error);
  if (kind === "blocked" || kind === "chat_not_found" || kind === "deactivated")
    await observeBotReachability(botId, userId, kind, "telegram-api", new Date(), attemptStartedAt);
  return kind;
}

// Only a provider refusal whose OPTIONAL record is still in flight can
// replace a deadline's generic error. It never extends admission or outlives
// the original attempt as permission to send through another bot.
const recordingRefusal = new WeakMap<AbortSignal, { error: unknown }>();
export const pendingProviderRefusal = (admission: AbortSignal) => recordingRefusal.get(admission);

export async function sendManagerReply<T>(
  botId: number,
  userId: number,
  route: string,
  clientId: string,
  send: () => Promise<T>,
  admission?: AbortSignal,
): Promise<T> {
  admission?.throwIfAborted();
  const blockedAt = await botBlockedAt(userId, botId);
  admission?.throwIfAborted();
  if (blockedAt) {
    logReplyDelivery(botId, userId, route, false, "confirmed_block", clientId);
    throw new ConfirmedBotBlock();
  }
  logReplyDelivery(botId, userId, route, true, "started", clientId);
  // A network receipt is about this attempt. It may arrive after a newer
  // inbound update for the same bot and guest, which must remain authoritative.
  const attemptStartedAt = new Date();
  try {
    const result = await send();
    // The provider receipt is authoritative for this send. Do not let an
    // optional status write eat the caller's deadline after Telegram accepted it.
    void observeBotReachability(
      botId,
      userId,
      "active",
      "telegram-api",
      new Date(),
      attemptStartedAt,
    ).catch(() => {});
    logReplyDelivery(botId, userId, route, true, "delivered", clientId);
    return result;
  } catch (e) {
    const kind: DeliveryFailure = deliveryFailureOf(e);
    const definitive = admission && !admission.aborted
      && (kind === "blocked" || kind === "chat_not_found" || kind === "deactivated");
    if (definitive) recordingRefusal.set(admission, { error: e });
    try {
      await observeDeliveryFailure(botId, userId, e, attemptStartedAt).catch(() => {});
    } finally {
      if (definitive) recordingRefusal.delete(admission);
    }
    logReplyDelivery(botId, userId, route, true, kind, clientId);
    throw e;
  }
}

/**
 * Other bots this guest has an open chat with (they started or wrote to it,
 * or it delivered to them last time), the most recent first.
 */
export async function otherActiveBots(userId: number, exceptBotId: number): Promise<number[]> {
  if (!dbAvailable() || userId <= 0) return [];
  await ensureBotReachability();
  const rows = await sql()<{ bot_id: string | number }[]>`
    SELECT bot_id FROM bot_chat_reachability
    WHERE tg_user_id = ${userId} AND bot_id <> ${exceptBotId} AND state = 'active'
    ORDER BY observed_at DESC LIMIT 5`;
  return rows.map((r) => Number(r.bot_id));
}
