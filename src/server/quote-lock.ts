import crypto from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { ensureRequestRoomSchema, getRequestRoom, type RequestRoomView } from "./request-room";
import { dbAvailable, ensureSchema, sql } from "./db";

/**
 * Quote Lock is the payment-safety boundary around a Request Room. It keeps
 * an immutable, customer-visible snapshot separate from the mutable room
 * conversation. A payment can only be bound to that snapshot and a refund
 * can only move through an explicit, auditable state transition.
 */

export const QUOTE_LOCK_STATES = [
  "locked",
  "payment_pending",
  "paid",
  "refund_pending",
  "refunded",
  "expired",
  "cancelled",
] as const;

export type QuoteLockState = (typeof QUOTE_LOCK_STATES)[number];
export type QuoteLockRole = "client" | "manager";

export type QuoteLine = {
  label: string;
  amountMinor: number;
};

export type QuoteSnapshot = {
  requestRoomId: string;
  sourceRoomVersion: number;
  sourceCommitmentVersion: number | null;
  profileId: string | null;
  profileName: string;
  city: string;
  date: string | null;
  duration: string | null;
  lines: QuoteLine[];
  amountMinor: number;
  currency: string;
  validUntil: string;
};

export type QuoteLockView = {
  id: string;
  roomId: string;
  state: QuoteLockState;
  snapshot: QuoteSnapshot;
  snapshotHash: string;
  paymentReferenceLast4: string | null;
  paymentBoundAt: string | null;
  refundReferenceLast4: string | null;
  refundRequestedAt: string | null;
  refundedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export const QUOTE_LOCK_TRANSITIONS: Record<QuoteLockState, readonly QuoteLockState[]> = {
  locked: ["payment_pending", "expired", "cancelled"],
  payment_pending: ["paid", "expired", "cancelled"],
  paid: ["refund_pending"],
  refund_pending: ["refunded"],
  refunded: [],
  expired: [],
  cancelled: [],
};

export const MAX_QUOTE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class QuoteLockError extends Error {
  constructor(
    public readonly code:
      | "DATABASE_UNAVAILABLE"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "IDEMPOTENCY_CONFLICT"
      | "CONCURRENT_UPDATE"
      | "QUOTE_EXISTS"
      | "QUOTE_NOT_READY"
      | "INVALID_QUOTE"
      | "QUOTE_EXPIRED"
      | "INVALID_STATE"
      | "PAYMENT_REFERENCE_REQUIRED"
      | "PAYMENT_REFERENCE_REUSED"
      | "REFUND_REFERENCE_REQUIRED",
  ) {
    super(code);
    this.name = "QuoteLockError";
  }
}

type QuoteRow = {
  id: string;
  room_id: string;
  state: QuoteLockState;
  version: number;
  snapshot: QuoteSnapshot;
  snapshot_hash: string;
  payment_reference_hash: string | null;
  payment_reference_last4: string | null;
  payment_bound_at: Date | string | null;
  refund_reference_hash: string | null;
  refund_reference_last4: string | null;
  refund_requested_at: Date | string | null;
  refunded_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type QuoteEventRow = {
  id: number;
  quote_id: string;
  idempotency_key: string;
  fingerprint: string;
  from_state: QuoteLockState;
  to_state: QuoteLockState;
  actor_tg_id: number | string;
  event: string;
  metadata: Record<string, unknown>;
  created_at: Date | string;
};

type ManagerActor = { id: number; role: "manager" };
type ClientActor = { id: number; role: "client" };
type QuoteActor = ManagerActor | ClientActor;

let schemaReady: Promise<void> | null = null;

function fail(code: ConstructorParameters<typeof QuoteLockError>[0]): never {
  throw new QuoteLockError(code);
}

function iso(value: Date | string | null): string | null {
  return value ? new Date(value).toISOString() : null;
}

function idempotencyKey(value: string): string {
  const key = value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(key)) fail("IDEMPOTENCY_CONFLICT");
  return key;
}

function fingerprint(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function quoteSnapshotHash(snapshot: QuoteSnapshot): string {
  return fingerprint(snapshot);
}

export function canQuoteTransition(from: QuoteLockState, to: QuoteLockState): boolean {
  return QUOTE_LOCK_TRANSITIONS[from].includes(to);
}

export function isQuoteLockExpired(snapshot: QuoteSnapshot, now = Date.now()): boolean {
  return Date.parse(snapshot.validUntil) <= now;
}

export function quoteReferenceHash(
  reference: string,
  missingCode:
    "PAYMENT_REFERENCE_REQUIRED" | "REFUND_REFERENCE_REQUIRED" = "PAYMENT_REFERENCE_REQUIRED",
): string {
  const normalized = reference.trim();
  if (!normalized) fail(missingCode);
  return fingerprint(normalized);
}

function referenceLast4(reference: string): string {
  return reference.trim().slice(-4).padStart(4, "•");
}

export function normalizeQuoteLines(lines: readonly QuoteLine[]): QuoteLine[] {
  if (lines.length < 1 || lines.length > 8) fail("INVALID_QUOTE");
  const normalized = lines.map((line) => {
    const label = String(line.label ?? "")
      .trim()
      .slice(0, 120);
    const amountMinor = line.amountMinor;
    if (
      !label ||
      !Number.isSafeInteger(amountMinor) ||
      amountMinor <= 0 ||
      amountMinor > 2_000_000_000
    )
      fail("INVALID_QUOTE");
    return { label, amountMinor };
  });
  return normalized;
}

export function normalizeQuoteSnapshot(
  room: RequestRoomView,
  input: {
    lines: readonly QuoteLine[];
    amountMinor: number;
    currency: string;
    validUntil: string;
  },
  now = Date.now(),
): QuoteSnapshot {
  const active = room.commitments.find((commitment) => commitment.status === "active") ?? null;
  if (!active || active.availability !== "confirmed") fail("QUOTE_NOT_READY");
  if (room.state !== "quote" && room.state !== "payment") fail("QUOTE_NOT_READY");

  const currency = input.currency.trim().toUpperCase();
  const lines = normalizeQuoteLines(input.lines);
  if (!/^[A-Z]{3}$/.test(currency)) fail("INVALID_QUOTE");
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) fail("INVALID_QUOTE");
  if (lines.reduce((total, line) => total + line.amountMinor, 0) !== input.amountMinor)
    fail("INVALID_QUOTE");

  const validUntil = new Date(input.validUntil);
  if (!Number.isFinite(validUntil.getTime())) fail("INVALID_QUOTE");
  if (validUntil.getTime() <= now || validUntil.getTime() > now + MAX_QUOTE_TTL_MS)
    fail("INVALID_QUOTE");
  if (active.validUntil && validUntil.getTime() > Date.parse(active.validUntil))
    fail("INVALID_QUOTE");
  if (active.amountMinor !== null && active.amountMinor !== input.amountMinor)
    fail("INVALID_QUOTE");
  if (active.currency && active.currency !== currency) fail("INVALID_QUOTE");
  if (active.paymentReference || active.paymentVerifiedAt) fail("INVALID_STATE");

  return {
    requestRoomId: room.id,
    sourceRoomVersion: room.version,
    sourceCommitmentVersion: room.currentCommitmentVersion,
    profileId: room.snapshot.profileId,
    profileName: room.snapshot.profileName,
    city: active.city ?? room.snapshot.city,
    date: active.date ?? room.snapshot.date,
    duration: active.duration ?? room.snapshot.duration,
    lines,
    amountMinor: input.amountMinor,
    currency,
    validUntil: validUntil.toISOString(),
  };
}

export function ensureQuoteSnapshotIntegrity(
  quote: Pick<QuoteLockView, "snapshot" | "snapshotHash">,
): boolean {
  return quoteSnapshotHash(quote.snapshot) === quote.snapshotHash;
}

export function ensureQuoteLockSchema(): Promise<void> {
  if (!dbAvailable()) throw new QuoteLockError("DATABASE_UNAVAILABLE");
  schemaReady ??= (async () => {
    await ensureRequestRoomSchema();
    await ensureSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS quote_locks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        room_id UUID NOT NULL REFERENCES request_rooms(id) ON DELETE CASCADE,
        state TEXT NOT NULL CHECK (state IN ('locked', 'payment_pending', 'paid', 'refund_pending', 'refunded', 'expired', 'cancelled')),
        version INT NOT NULL DEFAULT 1 CHECK (version > 0),
        idempotency_key TEXT NOT NULL,
        snapshot JSONB NOT NULL,
        snapshot_hash TEXT NOT NULL,
        payment_reference_hash TEXT,
        payment_reference_last4 TEXT,
        payment_bound_at TIMESTAMPTZ,
        refund_reference_hash TEXT,
        refund_reference_last4 TEXT,
        refund_requested_at TIMESTAMPTZ,
        refunded_at TIMESTAMPTZ,
        created_by BIGINT NOT NULL,
        updated_by BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (room_id, idempotency_key)
      )
    `;
    await s`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_quote_locks_payment_reference
      ON quote_locks (payment_reference_hash)
      WHERE payment_reference_hash IS NOT NULL
    `;
    await s`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_quote_locks_refund_reference
      ON quote_locks (refund_reference_hash)
      WHERE refund_reference_hash IS NOT NULL
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_quote_locks_room_created ON quote_locks(room_id, created_at DESC)`;
    await s`
      CREATE TABLE IF NOT EXISTS quote_lock_events (
        id BIGSERIAL PRIMARY KEY,
        quote_id UUID NOT NULL REFERENCES quote_locks(id) ON DELETE CASCADE,
        idempotency_key TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        from_state TEXT NOT NULL,
        to_state TEXT NOT NULL,
        actor_tg_id BIGINT NOT NULL,
        event TEXT NOT NULL,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (quote_id, idempotency_key)
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_quote_lock_events_quote ON quote_lock_events(quote_id, created_at DESC)`;
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

function mapQuote(row: QuoteRow, role: QuoteLockRole): QuoteLockView {
  const quote: QuoteLockView = {
    id: row.id,
    roomId: row.room_id,
    state: row.state,
    snapshot: row.snapshot,
    snapshotHash: row.snapshot_hash,
    paymentReferenceLast4: role === "manager" ? row.payment_reference_last4 : null,
    paymentBoundAt: role === "manager" ? iso(row.payment_bound_at) : null,
    refundReferenceLast4: role === "manager" ? row.refund_reference_last4 : null,
    refundRequestedAt: role === "manager" ? iso(row.refund_requested_at) : null,
    refundedAt: role === "manager" ? iso(row.refunded_at) : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
  if (!ensureQuoteSnapshotIntegrity(quote)) fail("INVALID_QUOTE");
  return quote;
}

async function roomForActor(roomId: string, actor: QuoteActor): Promise<RequestRoomView> {
  const room = await getRequestRoom(roomId, actor);
  if (!room) fail("NOT_FOUND");
  if (room.state === "cancelled" || room.state === "completed") fail("QUOTE_NOT_READY");
  return room;
}

async function quoteRow(
  tx: Sql | TransactionSql,
  quoteId: string,
  lock = false,
): Promise<QuoteRow | null> {
  const [row] = await tx<QuoteRow[]>`
    SELECT id, room_id, state, version, snapshot, snapshot_hash,
      payment_reference_hash, payment_reference_last4, payment_bound_at,
      refund_reference_hash, refund_reference_last4, refund_requested_at,
      refunded_at, created_by, updated_by, created_at, updated_at
    FROM quote_locks WHERE id = ${quoteId}::uuid ${lock ? tx`FOR UPDATE` : tx``}
    LIMIT 1`;
  return row ?? null;
}

async function latestQuoteRow(
  tx: Sql | TransactionSql,
  roomId: string,
  lock = false,
): Promise<QuoteRow | null> {
  const [row] = await tx<QuoteRow[]>`
    SELECT id, room_id, state, version, snapshot, snapshot_hash,
      payment_reference_hash, payment_reference_last4, payment_bound_at,
      refund_reference_hash, refund_reference_last4, refund_requested_at,
      refunded_at, created_by, updated_by, created_at, updated_at
    FROM quote_locks WHERE room_id = ${roomId}::uuid
    ORDER BY created_at DESC LIMIT 1 ${lock ? tx`FOR UPDATE` : tx``}`;
  return row ?? null;
}

async function eventFor(
  tx: Sql | TransactionSql,
  quoteId: string,
  key: string,
): Promise<QuoteEventRow | null> {
  const [event] = await tx<QuoteEventRow[]>`
    SELECT id, quote_id, idempotency_key, fingerprint, from_state, to_state, actor_tg_id, event, metadata, created_at
    FROM quote_lock_events WHERE quote_id = ${quoteId}::uuid AND idempotency_key = ${key} LIMIT 1`;
  return event ?? null;
}

async function expireIfNeeded(
  tx: Sql | TransactionSql,
  row: QuoteRow,
  now = Date.now(),
): Promise<QuoteRow> {
  if (!(["locked", "payment_pending"] as QuoteLockState[]).includes(row.state)) return row;
  if (!isQuoteLockExpired(row.snapshot, now)) return row;
  const key = `expire:${row.id}`;
  const existing = await eventFor(tx, row.id, key);
  if (existing) return (await quoteRow(tx, row.id, true)) ?? row;
  await tx`
    UPDATE quote_locks SET state = 'expired', version = version + 1, updated_at = now()
    WHERE id = ${row.id}::uuid AND state = ${row.state}`;
  await tx`
    INSERT INTO quote_lock_events ${tx({
      quote_id: row.id,
      idempotency_key: key,
      fingerprint: fingerprint({ event: "expired", quoteId: row.id }),
      from_state: row.state,
      to_state: "expired",
      actor_tg_id: 0,
      event: "expired",
      metadata: JSON.stringify({ reason: "valid_until_elapsed" }),
    })}`;
  return (await quoteRow(tx, row.id, true)) ?? row;
}

export async function getQuoteLock(
  roomId: string,
  actor: QuoteActor,
): Promise<QuoteLockView | null> {
  await ensureQuoteLockSchema();
  await roomForActor(roomId, actor);
  const result = await sql().begin(async (tx) => {
    const row = await latestQuoteRow(tx, roomId, true);
    return row ? expireIfNeeded(tx, row) : null;
  });
  return result ? mapQuote(result, actor.role) : null;
}

export async function createQuoteLock(
  roomId: string,
  managerId: number,
  input: { lines: readonly QuoteLine[]; amountMinor: number; currency: string; validUntil: string },
  keyInput: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  await ensureQuoteLockSchema();
  const room = await roomForActor(roomId, { id: managerId, role: "manager" });
  const key = idempotencyKey(keyInput);
  const snapshot = normalizeQuoteSnapshot(room, input);
  const snapshotHash = quoteSnapshotHash(snapshot);
  return await sql().begin(async (tx) => {
    const [existing] = await tx<QuoteRow[]>`
      SELECT id, room_id, state, version, snapshot, snapshot_hash,
        payment_reference_hash, payment_reference_last4, payment_bound_at,
        refund_reference_hash, refund_reference_last4, refund_requested_at,
        refunded_at, created_by, updated_by, created_at, updated_at
      FROM quote_locks WHERE room_id = ${roomId}::uuid AND idempotency_key = ${key} LIMIT 1`;
    if (existing) {
      if (existing.snapshot_hash !== snapshotHash) fail("IDEMPOTENCY_CONFLICT");
      return { quote: mapQuote(existing, "manager"), replayed: true };
    }
    const current = await latestQuoteRow(tx, roomId, true);
    if (current && ["locked", "payment_pending", "paid", "refund_pending"].includes(current.state))
      fail("QUOTE_EXISTS");
    const [row] = await tx<QuoteRow[]>`
      INSERT INTO quote_locks ${tx({
        room_id: roomId,
        state: "locked",
        version: 1,
        idempotency_key: key,
        snapshot: JSON.stringify(snapshot),
        snapshot_hash: snapshotHash,
        created_by: managerId,
        updated_by: managerId,
      })}
      RETURNING id, room_id, state, version, snapshot, snapshot_hash,
        payment_reference_hash, payment_reference_last4, payment_bound_at,
        refund_reference_hash, refund_reference_last4, refund_requested_at,
        refunded_at, created_by, updated_by, created_at, updated_at`;
    await tx`
      INSERT INTO quote_lock_events ${tx({
        quote_id: row.id,
        idempotency_key: `create:${key}`,
        fingerprint: fingerprint({ snapshotHash, key }),
        from_state: "locked",
        to_state: "locked",
        actor_tg_id: managerId,
        event: "created",
        metadata: JSON.stringify({ snapshotHash, sourceRoomVersion: snapshot.sourceRoomVersion }),
      })}`;
    return { quote: mapQuote(row, "manager"), replayed: false };
  });
}

async function transitionQuote(
  quoteId: string,
  actor: QuoteActor,
  to: QuoteLockState,
  keyInput: string,
  event: string,
  metadata: Record<string, unknown> = {},
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  await ensureQuoteLockSchema();
  const initial = await quoteRow(sql(), quoteId);
  if (!initial) fail("NOT_FOUND");
  await roomForActor(initial.room_id, actor);
  const key = idempotencyKey(keyInput);
  const payloadFingerprint = fingerprint({ quoteId, to, metadata });
  return await sql().begin(async (tx) => {
    const existingEvent = await eventFor(tx, quoteId, key);
    const locked = await quoteRow(tx, quoteId, true);
    if (!locked) fail("NOT_FOUND");
    const fresh = await expireIfNeeded(tx, locked);
    if (existingEvent) {
      if (existingEvent.fingerprint !== payloadFingerprint) fail("IDEMPOTENCY_CONFLICT");
      return { quote: mapQuote(fresh, actor.role), replayed: true };
    }
    if (fresh.state !== locked.state && to !== "expired") fail("QUOTE_EXPIRED");
    if (!canQuoteTransition(fresh.state, to)) fail("INVALID_STATE");
    await tx`
      UPDATE quote_locks SET state = ${to}, version = version + 1, updated_by = ${actor.id},
        updated_at = now(),
        refund_requested_at = CASE WHEN ${to} = 'refund_pending' THEN now() ELSE refund_requested_at END,
        refunded_at = CASE WHEN ${to} = 'refunded' THEN now() ELSE refunded_at END
      WHERE id = ${quoteId}::uuid AND version = ${fresh.version}`;
    await tx`
      INSERT INTO quote_lock_events ${tx({
        quote_id: quoteId,
        idempotency_key: key,
        fingerprint: payloadFingerprint,
        from_state: fresh.state,
        to_state: to,
        actor_tg_id: actor.id,
        event,
        metadata: JSON.stringify(metadata),
      })}`;
    const updated = await quoteRow(tx, quoteId, true);
    if (!updated) fail("NOT_FOUND");
    return { quote: mapQuote(updated, actor.role), replayed: false };
  });
}

export async function startQuoteRefund(
  quoteId: string,
  managerId: number,
  key: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  return transitionQuote(
    quoteId,
    { id: managerId, role: "manager" },
    "refund_pending",
    key,
    "refund_requested",
  );
}

export async function requestQuotePayment(
  quoteId: string,
  clientId: number,
  key: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  await ensureQuoteLockSchema();
  const row = await quoteRow(sql(), quoteId);
  if (!row) fail("NOT_FOUND");
  return transitionQuote(
    quoteId,
    { id: clientId, role: "client" },
    "payment_pending",
    key,
    "payment_requested",
  );
}

export async function recordQuotePayment(
  quoteId: string,
  managerId: number,
  paymentReference: string,
  keyInput: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  await ensureQuoteLockSchema();
  const row = await quoteRow(sql(), quoteId);
  if (!row) fail("NOT_FOUND");
  await roomForActor(row.room_id, { id: managerId, role: "manager" });
  const key = idempotencyKey(keyInput);
  const referenceHash = quoteReferenceHash(paymentReference);
  return await sql().begin(async (tx) => {
    const existingEvent = await eventFor(tx, quoteId, key);
    const locked = await quoteRow(tx, quoteId, true);
    if (!locked) fail("NOT_FOUND");
    const fresh = await expireIfNeeded(tx, locked);
    if (existingEvent) {
      if (existingEvent.fingerprint !== fingerprint({ referenceHash }))
        fail("IDEMPOTENCY_CONFLICT");
      return { quote: mapQuote(fresh, "manager"), replayed: true };
    }
    if (fresh.state === "expired") fail("QUOTE_EXPIRED");
    if (fresh.state !== "locked" && fresh.state !== "payment_pending") fail("INVALID_STATE");
    const [used] = await tx<{ id: string }[]>`
      SELECT id FROM quote_locks WHERE payment_reference_hash = ${referenceHash} AND id <> ${quoteId}::uuid LIMIT 1`;
    if (used) fail("PAYMENT_REFERENCE_REUSED");
    const payloadFingerprint = fingerprint({ referenceHash });
    await tx`
      UPDATE quote_locks SET state = 'paid', version = version + 1, updated_by = ${managerId},
        payment_reference_hash = ${referenceHash}, payment_reference_last4 = ${referenceLast4(paymentReference)},
        payment_bound_at = now(), updated_at = now()
      WHERE id = ${quoteId}::uuid AND version = ${fresh.version}`;
    await tx`
      INSERT INTO quote_lock_events ${tx({
        quote_id: quoteId,
        idempotency_key: key,
        fingerprint: payloadFingerprint,
        from_state: fresh.state,
        to_state: "paid",
        actor_tg_id: managerId,
        event: "payment_bound",
        metadata: JSON.stringify({ referenceLast4: referenceLast4(paymentReference) }),
      })}`;
    const updated = await quoteRow(tx, quoteId, true);
    if (!updated) fail("NOT_FOUND");
    return { quote: mapQuote(updated, "manager"), replayed: false };
  });
}

export async function completeQuoteRefund(
  quoteId: string,
  managerId: number,
  refundReference: string,
  keyInput: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  await ensureQuoteLockSchema();
  const row = await quoteRow(sql(), quoteId);
  if (!row) fail("NOT_FOUND");
  await roomForActor(row.room_id, { id: managerId, role: "manager" });
  const key = idempotencyKey(keyInput);
  const referenceHash = quoteReferenceHash(refundReference, "REFUND_REFERENCE_REQUIRED");
  return await sql().begin(async (tx) => {
    const existingEvent = await eventFor(tx, quoteId, key);
    const locked = await quoteRow(tx, quoteId, true);
    if (!locked) fail("NOT_FOUND");
    if (existingEvent) {
      if (existingEvent.fingerprint !== fingerprint({ referenceHash }))
        fail("IDEMPOTENCY_CONFLICT");
      return { quote: mapQuote(locked, "manager"), replayed: true };
    }
    if (locked.state !== "refund_pending") fail("INVALID_STATE");
    const [used] = await tx<{ id: string }[]>`
      SELECT id FROM quote_locks WHERE refund_reference_hash = ${referenceHash} AND id <> ${quoteId}::uuid LIMIT 1`;
    if (used) fail("PAYMENT_REFERENCE_REUSED");
    const payloadFingerprint = fingerprint({ referenceHash });
    await tx`
      UPDATE quote_locks SET state = 'refunded', version = version + 1, updated_by = ${managerId},
        refund_reference_hash = ${referenceHash}, refund_reference_last4 = ${referenceLast4(refundReference)},
        refunded_at = now(), updated_at = now()
      WHERE id = ${quoteId}::uuid AND version = ${locked.version}`;
    await tx`
      INSERT INTO quote_lock_events ${tx({
        quote_id: quoteId,
        idempotency_key: key,
        fingerprint: payloadFingerprint,
        from_state: "refund_pending",
        to_state: "refunded",
        actor_tg_id: managerId,
        event: "refund_completed",
        metadata: JSON.stringify({ referenceLast4: referenceLast4(refundReference) }),
      })}`;
    const updated = await quoteRow(tx, quoteId, true);
    if (!updated) fail("NOT_FOUND");
    return { quote: mapQuote(updated, "manager"), replayed: false };
  });
}
