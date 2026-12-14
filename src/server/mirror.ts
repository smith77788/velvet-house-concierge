import { dbAvailable, sql } from "./db";
import { encryptBackup, decryptBackup } from "./backup-crypto";
import { dataKey, dataKeysForDecrypt } from "./secrets";

// Mirror bots: the OWNER can stand up an extra bot that runs THIS same service
// (same catalogue, same database) as a resilient alternate entrance, so if the
// main bot is ever blocked, people still have a working door. The owner sends a
// token from @BotFather; we verify it, store it, and (see src/bot/mirror-run.ts)
// run a bot instance on it alongside the main one.
//
// Only an owner (ADMIN_IDS) may add one. Whoever holds a bot token can sign Mini
// App launch data for any Telegram id, so a token from a guest would be a key to
// other people's accounts. Mirrors added by anyone else (before this rule) are
// switched off and never used to run a bot or to verify a sign-in. Even an
// owner's mirror never signs staff in (src/server/telegram-auth.ts).
//
// Tokens are secret, so they are encrypted at rest with DATA_KEY (BOT_TOKEN
// until DATA_KEY is set; rows encrypted with BOT_TOKEN are re-encrypted with
// DATA_KEY the next time they are read). See ./secrets.

/** Owner ids from ADMIN_IDS (parsed like src/server/telegram-auth.ts, no import cycle). */
function ownerIds(): number[] {
  return (process.env.ADMIN_IDS || "")
    .split(/[^0-9]+/)
    .map((x) => Number(x))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
}

const isOwner = (id: number | null | undefined): boolean => !!id && ownerIds().includes(id);

export type MirrorRow = {
  botId: number;
  username: string;
  createdBy: number | null;
  active: boolean;
  createdAt: string;
  lastError: string | null;
};

const BOT_TOKEN_RE = /^\d{6,}:[A-Za-z0-9_-]{30,}$/;

let _schema: Promise<void> | null = null;
function ensureMirrorSchema(): Promise<void> {
  if (!_schema) {
    _schema = (async () => {
      await sql()`
        CREATE TABLE IF NOT EXISTS mirror_bots (
          bot_id BIGINT PRIMARY KEY,
          username TEXT NOT NULL,
          token_enc TEXT NOT NULL,
          created_by BIGINT,
          active BOOLEAN NOT NULL DEFAULT true,
          last_error TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

/** Encrypt with DATA_KEY (BOT_TOKEN until it is set). Null without any key. */
function enc(token: string): string | null {
  const key = dataKey();
  return key ? encryptBackup(Buffer.from(token, "utf8"), key).toString("base64") : null;
}

/**
 * Decrypt with the current key, or with an older one (BOT_TOKEN before DATA_KEY
 * was set). `stale` says the row should be re-encrypted with the current key.
 */
export function decryptMirrorToken(b64: string): { token: string; stale: boolean } | null {
  const keys = dataKeysForDecrypt();
  for (const [i, key] of keys.entries()) {
    try {
      const token = decryptBackup(Buffer.from(b64, "base64"), key).toString("utf8");
      return { token, stale: i > 0 };
    } catch {
      /* not this key */
    }
  }
  return null;
}

/** Ask Telegram who this token belongs to. Null when the token is invalid. */
export async function validateBotToken(
  token: string,
): Promise<{ id: number; username: string } | null> {
  if (!BOT_TOKEN_RE.test(token.trim())) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token.trim()}/getMe`, {
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: { id?: number; username?: string; is_bot?: boolean };
    } | null;
    if (!res.ok || !json?.ok || !json.result?.is_bot || !json.result.id || !json.result.username) {
      return null;
    }
    return { id: json.result.id, username: json.result.username };
  } catch {
    return null;
  }
}

export type AddMirrorResult =
  | { ok: true; botId: number; username: string; existed: boolean }
  | { ok: false; reason: "bad_token" | "no_db" | "is_main" | "forbidden" };

/** Validate and store a mirror token (owners only). Idempotent per bot id. */
export async function addMirror(token: string, createdBy: number | null): Promise<AddMirrorResult> {
  if (!isOwner(createdBy)) return { ok: false, reason: "forbidden" };
  if (!dbAvailable()) return { ok: false, reason: "no_db" };
  const me = await validateBotToken(token);
  if (!me) return { ok: false, reason: "bad_token" };
  // Adding the main bot's own token as a "mirror" would double-poll it.
  const mainId = Number((process.env.BOT_TOKEN ?? "").split(":")[0]);
  if (mainId && me.id === mainId) return { ok: false, reason: "is_main" };
  const tokenEnc = enc(token.trim());
  if (!tokenEnc) return { ok: false, reason: "no_db" };
  await ensureMirrorSchema();
  const existing = await sql()<{ bot_id: string }[]>`
    SELECT bot_id FROM mirror_bots WHERE bot_id = ${me.id}`;
  await sql()`
    INSERT INTO mirror_bots (bot_id, username, token_enc, created_by, active, last_error, updated_at)
    VALUES (${me.id}, ${me.username}, ${tokenEnc}, ${createdBy}, true, NULL, now())
    ON CONFLICT (bot_id) DO UPDATE SET
      username = EXCLUDED.username, token_enc = EXCLUDED.token_enc,
      created_by = EXCLUDED.created_by, active = true, last_error = NULL, updated_at = now()`;
  return { ok: true, botId: me.id, username: me.username, existed: existing.length > 0 };
}

/** All mirrors for the admin list (no tokens). */
export async function listMirrors(): Promise<MirrorRow[]> {
  if (!dbAvailable()) return [];
  await ensureMirrorSchema();
  const rows = await sql()<
    {
      bot_id: string;
      username: string;
      created_by: string | null;
      active: boolean;
      last_error: string | null;
      created_at: string;
    }[]
  >`SELECT bot_id, username, created_by, active, last_error, created_at
      FROM mirror_bots ORDER BY created_at DESC`;
  return rows.map((r) => ({
    botId: Number(r.bot_id),
    username: r.username,
    createdBy: r.created_by ? Number(r.created_by) : null,
    active: r.active,
    createdAt: r.created_at,
    lastError: r.last_error,
  }));
}

export const NOT_OWNER_MIRROR_NOTE = "Отключено: зеркала может добавлять только владелец";

/**
 * Switch off every mirror that was not added by a current owner. Returns how
 * many were switched off. Runs on every token sync, so a mirror also stops if
 * its creator is later removed from ADMIN_IDS.
 */
export async function disableNonOwnerMirrors(): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureMirrorSchema();
  const owners = ownerIds();
  const rows = await sql()<{ bot_id: string }[]>`
    UPDATE mirror_bots
       SET active = false, last_error = ${NOT_OWNER_MIRROR_NOTE}, updated_at = now()
     WHERE active = true
       AND (created_by IS NULL OR NOT (created_by = ANY(${owners}::bigint[])))
    RETURNING bot_id`;
  if (rows.length)
    console.warn(`[mirror] switched off ${rows.length} mirror(s) not added by an owner`);
  return rows.length;
}

/** Active owner-added mirror tokens for the runner and for init-data verification. */
export async function activeMirrorTokens(): Promise<{ botId: number; token: string }[]> {
  if (!dbAvailable()) return [];
  await ensureMirrorSchema();
  await disableNonOwnerMirrors();
  const owners = ownerIds();
  // The owner filter is repeated here so a mirror switched on by hand in the
  // database is still never trusted unless an owner added it.
  const rows = await sql()<{ bot_id: string; token_enc: string }[]>`
    SELECT bot_id, token_enc FROM mirror_bots
     WHERE active = true AND created_by = ANY(${owners}::bigint[])`;
  const out: { botId: number; token: string }[] = [];
  for (const r of rows) {
    const plain = decryptMirrorToken(r.token_enc);
    if (!plain) continue; // a token we can't decrypt (key changed): skip it
    out.push({ botId: Number(r.bot_id), token: plain.token });
    const fresh = plain.stale ? enc(plain.token) : null;
    if (fresh) {
      await sql()`UPDATE mirror_bots SET token_enc = ${fresh}, updated_at = now()
        WHERE bot_id = ${r.bot_id} AND token_enc = ${r.token_enc}`.catch(() => {});
    }
  }
  return out;
}

/**
 * Turn a mirror off (keeps the row) or back on. Only a mirror added by a
 * current owner can be switched on; returns false when that was refused.
 */
export async function setMirrorActive(botId: number, active: boolean): Promise<boolean> {
  if (!dbAvailable()) return false;
  await ensureMirrorSchema();
  if (!active) {
    await sql()`UPDATE mirror_bots SET active = false, updated_at = now() WHERE bot_id = ${botId}`;
    return true;
  }
  const rows = await sql()<{ bot_id: string }[]>`
    UPDATE mirror_bots SET active = true, last_error = NULL, updated_at = now()
     WHERE bot_id = ${botId} AND created_by = ANY(${ownerIds()}::bigint[])
    RETURNING bot_id`;
  return rows.length > 0;
}

/** Record why a mirror failed to start, so the admin can see it. */
export async function noteMirrorError(botId: number, message: string): Promise<void> {
  if (!dbAvailable()) return;
  await ensureMirrorSchema();
  await sql()`UPDATE mirror_bots SET last_error = ${message.slice(0, 500)}, updated_at = now()
    WHERE bot_id = ${botId}`;
}
