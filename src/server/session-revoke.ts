import { dbAvailable, ensureSchema, sql } from "./db";
import { noteSessionsRevoked, setRevokedSessions } from "./client-session";
import { broadcast, onBroadcast } from "./cluster-ipc";

// "Завершить все сеансы": a person (or an owner, for a manager) ends every
// website sign-in at once. The website session is a signed cookie valid for
// SESSION_DAYS, so a copied cookie would otherwise keep working, admin rights
// included, until it expires. Here we keep, per Telegram id, the moment before
// which every cookie stops counting; src/server/client-session.ts checks it on
// each read. Mini App launch data is signed by Telegram itself, ages out within
// a day and is not affected.
//
// Like managers and blocks, the cut-offs are cached in every server process
// so the synchronous sign-in check needs no database round trip.

let _ready: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function ensureTable(): Promise<void> {
  if (!_ready) {
    _ready = (async () => {
      await ensureSchema();
      await sql()`
        CREATE TABLE IF NOT EXISTS session_revocations (
          tg_user_id BIGINT PRIMARY KEY,
          revoked_before TIMESTAMPTZ NOT NULL,
          revoked_by BIGINT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
    })().catch((e) => {
      _ready = null;
      throw e;
    });
  }
  return _ready;
}

/** Reload every cut-off into this process. Cookies live SESSION_DAYS, older rows are moot. */
export async function refreshSessionRevocations(): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureTable();
  const rows = await sql()<{ tg_user_id: string; ms: string }[]>`
    SELECT tg_user_id, (extract(epoch FROM revoked_before) * 1000)::bigint::text AS ms
    FROM session_revocations
    WHERE revoked_before > now() - interval '40 days'`;
  setRevokedSessions(rows.map((r) => [Number(r.tg_user_id), Number(r.ms)]));
  return rows.length;
}

/** Load the cut-offs now and keep them fresh (another process may add one). */
export function startSessionRevokeSync(): Promise<number> {
  if (timer || !dbAvailable()) return Promise.resolve(0);
  const first = refreshSessionRevocations().catch((e) => {
    console.error("[sessions] load failed:", e);
    return 0;
  });
  timer = setInterval(() => {
    void refreshSessionRevocations().catch((e) => console.error("[sessions] refresh failed:", e));
  }, 60_000);
  timer.unref?.();
  return first;
}

onBroadcast("sessions-revoked", (payload) => {
  const p = payload as { id?: unknown; before?: unknown } | undefined;
  if (Number.isSafeInteger(p?.id) && Number.isFinite(p?.before))
    noteSessionsRevoked(p!.id as number, p!.before as number);
});

/**
 * End every website session of a person signed up to now. Returns the cut-off
 * in ms: a cookie signed after it (e.g. a fresh one for the device that asked)
 * stays valid. Throws without a database: a revocation that does not persist
 * would silently come back on the next restart.
 */
export async function revokeSessions(tgUserId: number, by: number | null): Promise<number> {
  if (!Number.isSafeInteger(tgUserId) || tgUserId <= 0) throw new Error("BAD_ID");
  if (!dbAvailable()) throw new Error("NO_DB");
  await ensureTable();
  const before = Date.now();
  await sql()`
    INSERT INTO session_revocations (tg_user_id, revoked_before, revoked_by)
    VALUES (${tgUserId}, to_timestamp(${before} / 1000.0), ${by})
    ON CONFLICT (tg_user_id) DO UPDATE
      SET revoked_before = GREATEST(session_revocations.revoked_before, EXCLUDED.revoked_before),
          revoked_by = EXCLUDED.revoked_by,
          updated_at = now()`;
  noteSessionsRevoked(tgUserId, before);
  broadcast("sessions-revoked", { id: tgUserId, before });
  return before;
}
