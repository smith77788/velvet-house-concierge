import { dbAvailable, ensureSchema, sql } from "./db";
import { SEND_METHODS } from "./vanish";

// Quiet notifications ("Тихие уведомления"): a guest or model chooses when
// the bot's messages arrive without sound or vibration, so a phone on the
// table at dinner or at work never buzzes with us. Telegram's
// disable_notification still delivers the message and the badge; only the
// sound and the banner's buzz are gone.
//
// • Opt-in, per person, switched on with /quiet. Nothing is sent to anyone
//   because of it; it only changes how our own messages arrive.
// • "night": 23:00–09:00 in the person's zone (Moscow by default, Dubai for
//   Arabic speakers), "always": every message.
// • Applied to every send through the bot (an API transformer) and to the
//   raw Bot API callers in src/server via quietBody().

export type QuietMode = "always" | "night";
export const QUIET_MODES: readonly QuietMode[] = ["night", "always"];
export const NIGHT_FROM = 23;
export const NIGHT_TO = 9;
/** Default zone offsets in minutes. */
export const MSK = 180;
export const GST = 240;

export function isQuietMode(v: unknown): v is QuietMode {
  return v === "always" || v === "night";
}

type Setting = { mode: QuietMode; offset: number };

const g = globalThis as typeof globalThis & { __quiet?: Map<number, Setting> };
const settings = (g.__quiet ??= new Map<number, Setting>());

/** Hour of day (0–23) at `offset` minutes from UTC. */
export function localHour(now: Date, offset: number): number {
  const m = (((now.getUTCHours() * 60 + now.getUTCMinutes() + offset) % 1440) + 1440) % 1440;
  return Math.floor(m / 60);
}

export function isNight(now: Date, offset: number): boolean {
  const h = localHour(now, offset);
  return h >= NIGHT_FROM || h < NIGHT_TO;
}

/** The person's setting, or null when off. Answers from memory. */
export function quietOf(userId: number): Setting | null {
  return settings.get(userId) ?? null;
}

/** Should a message to this chat arrive silently right now? */
export function isQuietNow(chatId: unknown, now: Date = new Date()): boolean {
  const id = Number(chatId);
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  const s = settings.get(id);
  if (!s) return false;
  return s.mode === "always" || isNight(now, s.offset);
}

/** A Bot API body with disable_notification added when the recipient asked for quiet. */
export function quietBody<T extends Record<string, unknown>>(
  method: string,
  body: T,
  now: Date = new Date(),
): T {
  if (!SEND_METHODS.has(method) || body.disable_notification !== undefined) return body;
  return isQuietNow(body.chat_id, now) ? { ...body, disable_notification: true } : body;
}

// ---------- storage ----------

let _ready: Promise<void> | null = null;

function ensureQuietSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    // A literal default: DDL takes no bind parameters ("could not determine
    // data type of parameter $1"), and the table was never created. 180 = MSK.
    await sql()`
      CREATE TABLE IF NOT EXISTS quiet_settings (
        tg_user_id BIGINT PRIMARY KEY,
        mode TEXT NOT NULL,
        utc_offset_min INT NOT NULL DEFAULT 180,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** Reload who has it on (at start and every few minutes). */
export async function loadQuiet(): Promise<void> {
  if (!dbAvailable()) return;
  await ensureQuietSchema();
  const rows = await sql()<{ tg_user_id: string; mode: string; utc_offset_min: number }[]>`
    SELECT tg_user_id, mode, utc_offset_min FROM quiet_settings`;
  settings.clear();
  for (const r of rows)
    if (isQuietMode(r.mode))
      settings.set(Number(r.tg_user_id), { mode: r.mode, offset: r.utc_offset_min });
}

/** Switch quiet on (a mode) or off (null). */
export async function setQuiet(
  userId: number,
  mode: QuietMode | null,
  offset: number = MSK,
): Promise<void> {
  await ensureQuietSchema();
  if (!mode) {
    await sql()`DELETE FROM quiet_settings WHERE tg_user_id = ${userId}`;
    settings.delete(userId);
    return;
  }
  await sql()`
    INSERT INTO quiet_settings (tg_user_id, mode, utc_offset_min)
    VALUES (${userId}, ${mode}, ${offset})
    ON CONFLICT (tg_user_id) DO UPDATE
      SET mode = EXCLUDED.mode, utc_offset_min = EXCLUDED.utc_offset_min, updated_at = now()`;
  settings.set(userId, { mode, offset });
}

/** Part of /forget (the row goes with GUEST_ERASE_TABLES): stop applying it now. */
export function forgetQuiet(userId: number): void {
  settings.delete(userId);
}
