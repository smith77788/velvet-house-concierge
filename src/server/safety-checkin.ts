import type { TransactionSql } from "postgres";
import { dbAvailable, ensureSchema, sql } from "./db";

export const DEFAULT_SAFETY_CHECKIN_TTL_SECONDS = 30 * 60;
export const MIN_SAFETY_CHECKIN_TTL_SECONDS = 60;
export const MAX_SAFETY_CHECKIN_TTL_SECONDS = 4 * 60 * 60;
export const SAFETY_CHECKIN_IDEMPOTENCY_KEY_MAX = 128;
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type SafetyCheckinStatus = "active" | "safe" | "help_requested" | "expired";
export type SafetyCheckinAction = "started" | "confirmed_safe" | "help_requested" | "expired";
export type SafetyCheckinSession = {
  id: string;
  status: SafetyCheckinStatus;
  startedAt: string;
  expiresAt: string;
  safeAt: string | null;
  helpRequestedAt: string | null;
  expiredAt: string | null;
  updatedAt: string;
};
export type StartSafetyCheckinInput = {
  userId: number;
  idempotencyKey: string;
  ttlSeconds?: number;
};
export type SafetyCheckinActionInput = {
  userId: number;
  sessionId: string;
  idempotencyKey: string;
};
export type SafetyCheckinFailureReason =
  | "not_found"
  | "expired"
  | "already_safe"
  | "already_help_requested"
  | "active_exists"
  | "idempotency_conflict";
export type SafetyCheckinMutationResult =
  | { ok: true; session: SafetyCheckinSession; replayed: boolean }
  | { ok: false; reason: SafetyCheckinFailureReason; session: SafetyCheckinSession | null };

export class SafetyCheckinError extends Error {
  constructor(
    public readonly code:
      | "DATABASE_UNAVAILABLE"
      | "INVALID_USER_ID"
      | "INVALID_IDEMPOTENCY_KEY"
      | "INVALID_SESSION_ID"
      | "INVALID_TTL"
      | "IDEMPOTENCY_CONFLICT",
  ) {
    super(code);
    this.name = "SafetyCheckinError";
  }
}

type Row = {
  id: string;
  tg_user_id: number | string;
  status: SafetyCheckinStatus;
  started_at: Date | string;
  expires_at: Date | string;
  safe_at: Date | string | null;
  help_requested_at: Date | string | null;
  expired_at: Date | string | null;
  start_idempotency_key: string;
  start_fingerprint: string;
  updated_at: Date | string;
};

let schemaReady: Promise<void> | null = null;

export function ensureSafetyCheckinSchema(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  if (!schemaReady) {
    const s = sql();
    schemaReady = (async () => {
      await ensureSchema();
      await s.unsafe(
        "CREATE TABLE IF NOT EXISTS safety_checkin_sessions (" +
          "id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tg_user_id BIGINT NOT NULL, " +
          "status TEXT NOT NULL CHECK (status IN ('active','safe','help_requested','expired')), " +
          "started_at TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL, " +
          "safe_at TIMESTAMPTZ, help_requested_at TIMESTAMPTZ, expired_at TIMESTAMPTZ, " +
          "start_idempotency_key TEXT NOT NULL, start_fingerprint TEXT NOT NULL, " +
          "updated_at TIMESTAMPTZ NOT NULL DEFAULT now())",
      );
      await s.unsafe(
        "CREATE TABLE IF NOT EXISTS safety_checkin_audit (" +
          "id UUID PRIMARY KEY DEFAULT gen_random_uuid(), " +
          "session_id UUID NOT NULL REFERENCES safety_checkin_sessions(id) ON DELETE CASCADE, " +
          "actor_tg_id BIGINT NOT NULL, action TEXT NOT NULL CHECK " +
          "(action IN ('started','confirmed_safe','help_requested','expired')), " +
          "from_status TEXT, to_status TEXT NOT NULL, idempotency_key TEXT NOT NULL, " +
          "created_at TIMESTAMPTZ NOT NULL DEFAULT now())",
      );
      await s.unsafe(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_safety_checkin_start_key " +
          "ON safety_checkin_sessions (tg_user_id, start_idempotency_key)",
      );
      await s.unsafe(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_safety_checkin_active_user " +
          "ON safety_checkin_sessions (tg_user_id) WHERE status = 'active'",
      );
      await s.unsafe(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_safety_checkin_audit_key " +
          "ON safety_checkin_audit (session_id, action, idempotency_key)",
      );
      await s.unsafe(
        "CREATE INDEX IF NOT EXISTS idx_safety_checkin_expiry " +
          "ON safety_checkin_sessions (status, expires_at)",
      );
      await s.unsafe(
        "CREATE INDEX IF NOT EXISTS idx_safety_checkin_audit_session " +
          "ON safety_checkin_audit (session_id, created_at DESC)",
      );
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

function fail(code: SafetyCheckinError["code"]): never {
  throw new SafetyCheckinError(code);
}
function userId(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) fail("INVALID_USER_ID");
  return value;
}
export function normalizeSafetyCheckinKey(value: string): string {
  const key = value.trim();
  if (key.length > SAFETY_CHECKIN_IDEMPOTENCY_KEY_MAX || !KEY_RE.test(key))
    fail("INVALID_IDEMPOTENCY_KEY");
  return key;
}
function sessionId(value: string): string {
  const id = value.trim();
  if (!UUID_RE.test(id)) fail("INVALID_SESSION_ID");
  return id;
}
function ttl(value: number | undefined): number {
  const result = value ?? DEFAULT_SAFETY_CHECKIN_TTL_SECONDS;
  if (
    !Number.isInteger(result) ||
    result < MIN_SAFETY_CHECKIN_TTL_SECONDS ||
    result > MAX_SAFETY_CHECKIN_TTL_SECONDS
  )
    fail("INVALID_TTL");
  return result;
}
export function normalizeStartSafetyCheckinInput(
  input: StartSafetyCheckinInput,
): Required<StartSafetyCheckinInput> {
  return {
    userId: userId(input.userId),
    idempotencyKey: normalizeSafetyCheckinKey(input.idempotencyKey),
    ttlSeconds: ttl(input.ttlSeconds),
  };
}
export function normalizeSafetyCheckinActionInput(
  input: SafetyCheckinActionInput,
): SafetyCheckinActionInput {
  return {
    userId: userId(input.userId),
    sessionId: sessionId(input.sessionId),
    idempotencyKey: normalizeSafetyCheckinKey(input.idempotencyKey),
  };
}

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
function mapRow(row: Row, now: Date): SafetyCheckinSession {
  const expiresAt = iso(row.expires_at) ?? "";
  const status: SafetyCheckinStatus =
    row.status === "active" && new Date(expiresAt).getTime() <= now.getTime()
      ? "expired"
      : row.status;
  return {
    id: row.id,
    status,
    startedAt: iso(row.started_at) ?? "",
    expiresAt,
    safeAt: iso(row.safe_at),
    helpRequestedAt: iso(row.help_requested_at),
    expiredAt: iso(row.expired_at) ?? (status === "expired" ? expiresAt : null),
    updatedAt: iso(row.updated_at) ?? "",
  };
}
async function now(tx: TransactionSql): Promise<Date> {
  const rows = await tx.unsafe<{ now: Date }[]>("SELECT now() AS now");
  return new Date(rows[0]?.now ?? Date.now());
}
function lockUser(tx: TransactionSql, id: number, key: string) {
  return tx.unsafe("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "safety-checkin:" + id + ":" + key,
  ]);
}
function lockSession(tx: TransactionSql, id: string) {
  return tx.unsafe("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "safety-checkin-session:" + id,
  ]);
}
async function audit(
  tx: TransactionSql,
  value: {
    sessionId: string;
    actor: number;
    action: SafetyCheckinAction;
    from: SafetyCheckinStatus | null;
    to: SafetyCheckinStatus;
    key: string;
  },
): Promise<void> {
  await tx.unsafe(
    "INSERT INTO safety_checkin_audit " +
      "(session_id,actor_tg_id,action,from_status,to_status,idempotency_key) " +
      "VALUES ($1::uuid,$2,$3,$4,$5,$6) ON CONFLICT (session_id,action,idempotency_key) DO NOTHING",
    [value.sessionId, value.actor, value.action, value.from, value.to, value.key],
  );
}
async function expireIfDue(tx: TransactionSql, row: Row, at: Date, actor: number): Promise<Row> {
  if (row.status !== "active" || new Date(row.expires_at) > at) return row;
  const rows = await tx.unsafe<Row[]>(
    "UPDATE safety_checkin_sessions SET " +
      "status='expired', expired_at=COALESCE(expired_at,$1), updated_at=$1 " +
      "WHERE id=$2::uuid AND status='active' AND expires_at <= $1 RETURNING *",
    [at, row.id],
  );
  const expired = rows[0];
  if (!expired) return row;
  await audit(tx, {
    sessionId: row.id,
    actor,
    action: "expired",
    from: "active",
    to: "expired",
    key: "ttl:" + row.id,
  });
  return expired;
}

export async function startSafetyCheckin(
  raw: StartSafetyCheckinInput,
): Promise<SafetyCheckinMutationResult> {
  if (!dbAvailable()) fail("DATABASE_UNAVAILABLE");
  const input = normalizeStartSafetyCheckinInput(raw);
  await ensureSafetyCheckinSchema();
  return sql().begin(async (tx) => {
    await lockUser(tx, input.userId, input.idempotencyKey);
    const at = await now(tx);
    const previous = (
      await tx.unsafe<Row[]>(
        "SELECT * FROM safety_checkin_sessions WHERE tg_user_id=$1 AND start_idempotency_key=$2 FOR UPDATE",
        [input.userId, input.idempotencyKey],
      )
    ).at(0);
    if (previous) {
      if (previous.start_fingerprint !== String(input.ttlSeconds)) fail("IDEMPOTENCY_CONFLICT");
      return {
        ok: true as const,
        session: mapRow(await expireIfDue(tx, previous, at, input.userId), at),
        replayed: true,
      };
    }
    const active = (
      await tx.unsafe<Row[]>(
        "SELECT * FROM safety_checkin_sessions WHERE tg_user_id=$1 AND status='active' " +
          "ORDER BY started_at DESC LIMIT 1 FOR UPDATE",
        [input.userId],
      )
    ).at(0);
    if (active) {
      const current = await expireIfDue(tx, active, at, input.userId);
      if (current.status === "active")
        return {
          ok: false as const,
          reason: "active_exists" as const,
          session: mapRow(current, at),
        };
    }
    const expires = new Date(at.getTime() + input.ttlSeconds * 1000);
    const created = (
      await tx.unsafe<Row[]>(
        "INSERT INTO safety_checkin_sessions " +
          "(tg_user_id,status,started_at,expires_at,start_idempotency_key,start_fingerprint,updated_at) " +
          "VALUES ($1,'active',$2,$3,$4,$5,$2) RETURNING *",
        [input.userId, at, expires, input.idempotencyKey, String(input.ttlSeconds)],
      )
    ).at(0);
    if (!created) throw new Error("SAFETY_CHECKIN_INSERT_FAILED");
    await audit(tx, {
      sessionId: created.id,
      actor: input.userId,
      action: "started",
      from: null,
      to: "active",
      key: input.idempotencyKey,
    });
    return { ok: true as const, session: mapRow(created, at), replayed: false };
  });
}

async function action(
  raw: SafetyCheckinActionInput,
  kind: "confirmed_safe" | "help_requested",
): Promise<SafetyCheckinMutationResult> {
  if (!dbAvailable()) fail("DATABASE_UNAVAILABLE");
  const input = normalizeSafetyCheckinActionInput(raw);
  await ensureSafetyCheckinSchema();
  return sql().begin(async (tx) => {
    await lockSession(tx, input.sessionId);
    const row = (
      await tx.unsafe<Row[]>(
        "SELECT * FROM safety_checkin_sessions WHERE id=$1::uuid AND tg_user_id=$2 FOR UPDATE",
        [input.sessionId, input.userId],
      )
    ).at(0);
    if (!row) return { ok: false as const, reason: "not_found" as const, session: null };
    const at = await now(tx);
    const replay = (
      await tx.unsafe<{ id: string }[]>(
        "SELECT id FROM safety_checkin_audit WHERE session_id=$1::uuid AND action=$2 AND idempotency_key=$3 LIMIT 1",
        [input.sessionId, kind, input.idempotencyKey],
      )
    ).at(0);
    if (replay) return { ok: true as const, session: mapRow(row, at), replayed: true };
    const current = await expireIfDue(tx, row, at, input.userId);
    if (current.status === "expired")
      return { ok: false as const, reason: "expired" as const, session: mapRow(current, at) };
    if (current.status === "safe")
      return { ok: false as const, reason: "already_safe" as const, session: mapRow(current, at) };
    if (current.status === "help_requested")
      return {
        ok: false as const,
        reason: "already_help_requested" as const,
        session: mapRow(current, at),
      };
    const next = kind === "confirmed_safe" ? "safe" : "help_requested";
    const updated = (
      await tx.unsafe<Row[]>(
        "UPDATE safety_checkin_sessions SET " +
          "status=$1, safe_at=CASE WHEN $1='safe' THEN $2 ELSE safe_at END, " +
          "help_requested_at=CASE WHEN $1='help_requested' THEN $2 ELSE help_requested_at END, updated_at=$2 " +
          "WHERE id=$3::uuid AND tg_user_id=$4 AND status='active' RETURNING *",
        [next, at, input.sessionId, input.userId],
      )
    ).at(0);
    if (!updated) return { ok: false as const, reason: "expired" as const, session: null };
    await audit(tx, {
      sessionId: updated.id,
      actor: input.userId,
      action: kind,
      from: "active",
      to: next,
      key: input.idempotencyKey,
    });
    return { ok: true as const, session: mapRow(updated, at), replayed: false };
  });
}
export function confirmSafetyCheckin(input: SafetyCheckinActionInput) {
  return action(input, "confirmed_safe");
}
export function requestSafetyCheckinHelp(input: SafetyCheckinActionInput) {
  return action(input, "help_requested");
}

export async function expireSafetyCheckin(
  raw: SafetyCheckinActionInput,
): Promise<SafetyCheckinMutationResult> {
  if (!dbAvailable()) fail("DATABASE_UNAVAILABLE");
  const input = normalizeSafetyCheckinActionInput(raw);
  await ensureSafetyCheckinSchema();
  return sql().begin(async (tx) => {
    await lockSession(tx, input.sessionId);
    const row = (
      await tx.unsafe<Row[]>(
        "SELECT * FROM safety_checkin_sessions WHERE id=$1::uuid AND tg_user_id=$2 FOR UPDATE",
        [input.sessionId, input.userId],
      )
    ).at(0);
    if (!row) return { ok: false as const, reason: "not_found" as const, session: null };
    const at = await now(tx);
    const replay = (
      await tx.unsafe<{ id: string }[]>(
        "SELECT id FROM safety_checkin_audit WHERE session_id=$1::uuid AND action='expired' AND idempotency_key=$2 LIMIT 1",
        [input.sessionId, input.idempotencyKey],
      )
    ).at(0);
    if (replay) return { ok: true as const, session: mapRow(row, at), replayed: true };
    if (row.status !== "active") {
      const current = await expireIfDue(tx, row, at, input.userId);
      const reason =
        current.status === "expired"
          ? "expired"
          : current.status === "safe"
            ? "already_safe"
            : "already_help_requested";
      return { ok: false as const, reason, session: mapRow(current, at) };
    }
    const expired = (
      await tx.unsafe<Row[]>(
        "UPDATE safety_checkin_sessions SET " +
          "status='expired',expired_at=$1,updated_at=$1 WHERE id=$2::uuid AND tg_user_id=$3 AND status='active' RETURNING *",
        [at, input.sessionId, input.userId],
      )
    ).at(0);
    if (!expired) return { ok: false as const, reason: "expired" as const, session: null };
    await audit(tx, {
      sessionId: expired.id,
      actor: input.userId,
      action: "expired",
      from: "active",
      to: "expired",
      key: input.idempotencyKey,
    });
    return { ok: true as const, session: mapRow(expired, at), replayed: false };
  });
}

export async function expireSafetyCheckins(limit = 100): Promise<number> {
  if (!dbAvailable() || !Number.isInteger(limit) || limit < 1 || limit > 500) return 0;
  await ensureSafetyCheckinSchema();
  return sql().begin(async (tx) => {
    const at = await now(tx);
    const rows = await tx.unsafe<Row[]>(
      "WITH due AS (SELECT id FROM safety_checkin_sessions " +
        "WHERE status='active' AND expires_at <= $1 ORDER BY expires_at LIMIT $2 FOR UPDATE SKIP LOCKED) " +
        "UPDATE safety_checkin_sessions s SET status='expired',expired_at=COALESCE(s.expired_at,$1),updated_at=$1 " +
        "FROM due WHERE s.id=due.id RETURNING s.*",
      [at, limit],
    );
    for (const row of rows)
      await audit(tx, {
        sessionId: row.id,
        actor: 0,
        action: "expired",
        from: "active",
        to: "expired",
        key: "ttl:" + row.id,
      });
    return rows.length;
  });
}

export async function getMySafetyCheckin(user: number): Promise<SafetyCheckinSession | null> {
  if (!dbAvailable()) return null;
  const id = userId(user);
  await ensureSafetyCheckinSchema();
  return sql().begin(async (tx) => {
    const row = (
      await tx.unsafe<Row[]>(
        "SELECT * FROM safety_checkin_sessions " +
          "WHERE tg_user_id=$1 ORDER BY started_at DESC LIMIT 1 FOR UPDATE",
        [id],
      )
    ).at(0);
    if (!row) return null;
    const at = await now(tx);
    return mapRow(await expireIfDue(tx, row, at, id), at);
  });
}
