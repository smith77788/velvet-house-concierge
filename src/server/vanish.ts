import { dbAvailable, ensureSchema, sql } from "./db";

// Vanishing chat ("Исчезающий чат"): a guest sets a timer and every message in
// their chat with the bot, theirs and ours, is deleted from Telegram on both
// sides once it is that old. Secret chats with self-destruct exist only
// between people in Telegram; bots have nothing like it, so the bot keeps the
// message ids itself and deletes them on time.
//
// • Telegram lets a bot delete messages in a private chat only within 48
//   hours, so the longest timer is 24 hours and anything older than
//   DELETE_LIMIT_HOURS is dropped from the queue.
// • Only the Telegram copies vanish. What a manager needs to help (requests,
//   the CRM conversation) is kept under the usual retention rules; the guest
//   is told so when switching it on.
// • Opt-in and per guest. Turning it off keeps what was not deleted yet.

/** Timers a guest can pick, in minutes. 0 = off. */
export const VANISH_TIMERS = [60, 360, 1440] as const;
export type VanishTimer = (typeof VANISH_TIMERS)[number];

/** Telegram refuses to delete private-chat messages older than 48 hours. */
export const DELETE_LIMIT_HOURS = 47;
/** deleteMessages takes at most 100 ids per call. */
export const DELETE_BATCH = 100;

export function isVanishTimer(n: number): n is VanishTimer {
  return (VANISH_TIMERS as readonly number[]).includes(n);
}

/** Methods whose result is a sent message (or several) in the chat. */
export const SEND_METHODS = new Set([
  "sendMessage",
  "sendPhoto",
  "sendVideo",
  "sendAnimation",
  "sendAudio",
  "sendDocument",
  "sendVoice",
  "sendVideoNote",
  "sendSticker",
  "sendLocation",
  "sendVenue",
  "sendContact",
  "sendPoll",
  "sendDice",
  "sendInvoice",
  "sendPaidMedia",
  "sendMediaGroup",
  "copyMessage",
  "forwardMessage",
  "copyMessages",
  "forwardMessages",
]);

/** Message ids in a Bot API send result: one message, an album, or copied ids. */
export function sentMessageIds(result: unknown): number[] {
  const one = (r: unknown): number | null => {
    const id = (r as { message_id?: unknown } | null)?.message_id;
    return typeof id === "number" && id > 0 ? id : null;
  };
  if (Array.isArray(result)) return result.map(one).filter((x): x is number => x !== null);
  const id = one(result);
  return id === null ? [] : [id];
}

/** Group due ids by chat and cut them into deleteMessages-sized batches. */
export function deleteBatches(
  rows: { chat_id: number | string; message_id: number }[],
): { chatId: number; ids: number[] }[] {
  const byChat = new Map<number, number[]>();
  for (const r of rows) {
    const chat = Number(r.chat_id);
    byChat.set(chat, [...(byChat.get(chat) ?? []), r.message_id]);
  }
  const out: { chatId: number; ids: number[] }[] = [];
  for (const [chatId, ids] of byChat) {
    const sorted = [...new Set(ids)].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i += DELETE_BATCH)
      out.push({ chatId, ids: sorted.slice(i, i + DELETE_BATCH) });
  }
  return out;
}

// ---------- who has it on (shared by the bot and the pages bundles) ----------

const g = globalThis as typeof globalThis & { __vanishTimers?: Map<number, number> };
const timers = (g.__vanishTimers ??= new Map<number, number>());

/** The guest's timer in minutes, 0 when off. Answers from memory. */
export function vanishTimerOf(userId: number): number {
  return timers.get(userId) ?? 0;
}

// ---------- storage ----------

let _ready: Promise<void> | null = null;

export function ensureVanishSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS vanish_settings (
        tg_user_id BIGINT PRIMARY KEY,
        ttl_minutes INT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await sql()`
      CREATE TABLE IF NOT EXISTS vanish_queue (
        chat_id BIGINT NOT NULL,
        message_id INT NOT NULL,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        delete_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (chat_id, message_id)
      )
    `;
    await sql()`CREATE INDEX IF NOT EXISTS vanish_queue_due ON vanish_queue (delete_at)`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** Reload who has the timer on (at start and on every sweep). */
export async function loadVanishTimers(): Promise<void> {
  if (!dbAvailable()) return;
  await ensureVanishSchema();
  const rows = await sql()<{ tg_user_id: string; ttl_minutes: number }[]>`
    SELECT tg_user_id, ttl_minutes FROM vanish_settings WHERE ttl_minutes > 0`;
  timers.clear();
  for (const r of rows) timers.set(Number(r.tg_user_id), r.ttl_minutes);
}

/** Switch the timer on (minutes) or off (0). Off forgets what was still queued. */
export async function setVanishTimer(userId: number, minutes: number): Promise<void> {
  if (minutes !== 0 && !isVanishTimer(minutes)) throw new Error("bad timer");
  await ensureVanishSchema();
  if (minutes === 0) {
    await sql()`DELETE FROM vanish_settings WHERE tg_user_id = ${userId}`;
    await sql()`DELETE FROM vanish_queue WHERE chat_id = ${userId}`;
    timers.delete(userId);
    return;
  }
  await sql()`
    INSERT INTO vanish_settings (tg_user_id, ttl_minutes) VALUES (${userId}, ${minutes})
    ON CONFLICT (tg_user_id) DO UPDATE SET ttl_minutes = EXCLUDED.ttl_minutes, updated_at = now()`;
  // Messages already waiting follow the new timer, counted from when they were sent.
  await sql()`
    UPDATE vanish_queue SET delete_at = sent_at + make_interval(mins => ${minutes}::int)
    WHERE chat_id = ${userId}`;
  timers.set(userId, minutes);
}

/**
 * Remember messages in a guest's private chat for deletion. A no-op unless
 * that guest has the timer on, so it is cheap to call after every send.
 */
export async function noteVanishing(chatId: number, messageIds: number[]): Promise<void> {
  const ttl = vanishTimerOf(chatId);
  if (!ttl || !messageIds.length || !dbAvailable()) return;
  try {
    await ensureVanishSchema();
    await sql()`
      INSERT INTO vanish_queue (chat_id, message_id, delete_at)
      SELECT ${chatId}, id, now() + make_interval(mins => ${ttl}::int)
      FROM unnest(${messageIds}::int[]) AS id
      ON CONFLICT DO NOTHING`;
  } catch (e) {
    console.warn("[vanish] note failed:", (e as Error).message);
  }
}

/** Fire-and-forget form for raw Bot API callers: pass the method and its result. */
export function noteBotSend(method: string, chatId: unknown, result: unknown): void {
  const chat = Number(chatId);
  if (!SEND_METHODS.has(method) || !Number.isSafeInteger(chat) || chat <= 0) return;
  if (!vanishTimerOf(chat)) return;
  void noteVanishing(chat, sentMessageIds(result));
}

/** Take messages due now (or everything of one chat, for "erase now"). */
export async function takeDueVanishing(
  opts: { chatId?: number; limit?: number } = {},
): Promise<{ chat_id: string; message_id: number }[]> {
  if (!dbAvailable()) return [];
  await ensureVanishSchema();
  const s = sql();
  // Too old for Telegram to delete: nothing more can be done for these.
  await s`DELETE FROM vanish_queue
    WHERE sent_at < now() - make_interval(hours => ${DELETE_LIMIT_HOURS}::int)`;
  const limit = Math.max(1, Math.min(2000, opts.limit ?? 1000));
  const where = opts.chatId !== undefined ? s`chat_id = ${opts.chatId}` : s`delete_at <= now()`;
  return await s<{ chat_id: string; message_id: number }[]>`
    DELETE FROM vanish_queue WHERE (chat_id, message_id) IN (
      SELECT chat_id, message_id FROM vanish_queue WHERE ${where}
      ORDER BY delete_at LIMIT ${limit}
    )
    RETURNING chat_id, message_id`;
}

/** How many messages of this chat are waiting to vanish. */
export async function pendingVanishing(chatId: number): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureVanishSchema();
  const [r] = await sql()<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM vanish_queue WHERE chat_id = ${chatId}`;
  return r?.n ?? 0;
}

/** Forget a guest entirely (/forget). */
export async function eraseVanish(userId: number): Promise<void> {
  if (!dbAvailable()) return;
  await ensureVanishSchema();
  await sql()`DELETE FROM vanish_settings WHERE tg_user_id = ${userId}`;
  timers.delete(userId);
}
