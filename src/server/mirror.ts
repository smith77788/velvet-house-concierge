import { dbAvailable, sql } from "./db";
import { encryptBackup, decryptBackup } from "./backup-crypto";

// Mirror bots: a guest can stand up their own bot that runs THIS same service
// (same catalogue, same database) as a resilient alternate entrance — so if the
// main bot is ever blocked, people still have a working door. The guest sends a
// token from @BotFather; we verify it, store it, and (see src/bot/mirror-run.ts)
// run a bot instance on it alongside the main one. The creator gets NO admin
// rights: a mirror is just another front door to the same service.
//
// Tokens are secret, so they are encrypted at rest with a key derived from the
// main BOT_TOKEN (the same server secret the deployment already holds).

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
    })();
  }
  return _schema;
}

function secret(): string {
  return process.env.BOT_TOKEN?.trim() || "velvet-mirror-fallback-key";
}
const enc = (token: string) =>
  encryptBackup(Buffer.from(token, "utf8"), secret()).toString("base64");
const dec = (b64: string) => decryptBackup(Buffer.from(b64, "base64"), secret()).toString("utf8");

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
  | { ok: false; reason: "bad_token" | "no_db" | "is_main" };

/** Validate and store a mirror token. Idempotent per bot id (re-adds refresh it). */
export async function addMirror(token: string, createdBy: number | null): Promise<AddMirrorResult> {
  if (!dbAvailable()) return { ok: false, reason: "no_db" };
  const me = await validateBotToken(token);
  if (!me) return { ok: false, reason: "bad_token" };
  // Adding the main bot's own token as a "mirror" would double-poll it.
  const mainId = Number((process.env.BOT_TOKEN ?? "").split(":")[0]);
  if (mainId && me.id === mainId) return { ok: false, reason: "is_main" };
  await ensureMirrorSchema();
  const existing = await sql()<{ bot_id: string }[]>`
    SELECT bot_id FROM mirror_bots WHERE bot_id = ${me.id}`;
  await sql()`
    INSERT INTO mirror_bots (bot_id, username, token_enc, created_by, active, last_error, updated_at)
    VALUES (${me.id}, ${me.username}, ${enc(token.trim())}, ${createdBy}, true, NULL, now())
    ON CONFLICT (bot_id) DO UPDATE SET
      username = EXCLUDED.username, token_enc = EXCLUDED.token_enc,
      active = true, last_error = NULL, updated_at = now()`;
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

/** Active mirror tokens for the runner and for init-data verification. */
export async function activeMirrorTokens(): Promise<{ botId: number; token: string }[]> {
  if (!dbAvailable()) return [];
  await ensureMirrorSchema();
  const rows = await sql()<{ bot_id: string; token_enc: string }[]>`
    SELECT bot_id, token_enc FROM mirror_bots WHERE active = true`;
  const out: { botId: number; token: string }[] = [];
  for (const r of rows) {
    try {
      out.push({ botId: Number(r.bot_id), token: dec(r.token_enc) });
    } catch {
      /* a token we can't decrypt (key changed): skip it */
    }
  }
  return out;
}

/** Turn a mirror off (keeps the row) or back on. */
export async function setMirrorActive(botId: number, active: boolean): Promise<void> {
  if (!dbAvailable()) return;
  await ensureMirrorSchema();
  await sql()`UPDATE mirror_bots SET active = ${active}, updated_at = now() WHERE bot_id = ${botId}`;
}

/** Record why a mirror failed to start, so the admin can see it. */
export async function noteMirrorError(botId: number, message: string): Promise<void> {
  if (!dbAvailable()) return;
  await ensureMirrorSchema();
  await sql()`UPDATE mirror_bots SET last_error = ${message.slice(0, 500)}, updated_at = now()
    WHERE bot_id = ${botId}`;
}
