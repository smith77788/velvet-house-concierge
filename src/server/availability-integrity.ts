import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";
import type { TransactionSql } from "postgres";

/**
 * Availability is a reservation of a named resource over a half-open time
 * interval [startAt, endAt). The resource key is deliberately opaque: the
 * caller can use a profile id, or a profile/city combination when a profile
 * can be booked independently in more than one place.
 */

export const DEFAULT_HOLD_TTL_SECONDS = 5 * 60;
export const DEFAULT_CONFIRMATION_TTL_SECONDS = 15 * 60;
export const MAX_TTL_SECONDS = 24 * 60 * 60;

const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})$/;

export type AvailabilityReservationState = "held" | "confirmed" | "released" | "expired";
export type AvailabilitySlotState = "available" | "held" | "confirmed" | "unavailable";

export type AvailabilityReservation = {
  id: string;
  resourceKey: string;
  startAt: string;
  endAt: string;
  state: AvailabilityReservationState;
  expiresAt: string;
  holdIdempotencyKey: string;
  confirmedAt: string | null;
  releasedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AvailabilitySlot = {
  state: AvailabilitySlotState;
  reservation: AvailabilityReservation | null;
};

export type CreateAvailabilityHoldInput = {
  resourceKey: string;
  startAt: string;
  endAt: string;
  idempotencyKey: string;
  holdTtlSeconds?: number;
};

export type CreateAvailabilityHoldResult =
  | { ok: true; reservation: AvailabilityReservation; replayed: boolean }
  | {
      ok: false;
      reason: "conflict";
      reservation: AvailabilityReservation;
    };

export type ConfirmAvailabilityInput = {
  reservationId: string;
  idempotencyKey: string;
  confirmationTtlSeconds?: number;
};

export type ConfirmAvailabilityResult =
  | { ok: true; reservation: AvailabilityReservation; replayed: boolean }
  | {
      ok: false;
      reason: "not_found" | "expired" | "released" | "already_confirmed" | "idempotency_conflict";
      reservation: AvailabilityReservation | null;
    };

export class AvailabilityIntegrityError extends Error {
  constructor(
    public readonly code:
      | "DATABASE_UNAVAILABLE"
      | "INVALID_RESOURCE_KEY"
      | "INVALID_TIME_RANGE"
      | "INVALID_IDEMPOTENCY_KEY"
      | "INVALID_RESERVATION_ID"
      | "INVALID_TTL"
      | "IDEMPOTENCY_CONFLICT",
  ) {
    super(code);
    this.name = "AvailabilityIntegrityError";
  }
}

type ReservationRow = {
  id: string;
  resource_key: string;
  start_at: Date | string;
  end_at: Date | string;
  state: AvailabilityReservationState;
  hold_idempotency_key: string;
  hold_fingerprint: string;
  confirmation_idempotency_key: string | null;
  confirmation_fingerprint: string | null;
  expires_at: Date | string;
  confirmed_at: Date | string | null;
  released_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

let _schema: Promise<void> | null = null;

/** The feature owns its table and is safe to initialize independently. */
export function ensureAvailabilityIntegritySchema(): Promise<void> {
  if (!_schema) {
    const s = sql();
    _schema = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS availability_integrity_reservations (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          resource_key TEXT NOT NULL,
          start_at TIMESTAMPTZ NOT NULL,
          end_at TIMESTAMPTZ NOT NULL,
          state TEXT NOT NULL CHECK (state IN ('held', 'confirmed', 'released', 'expired')),
          hold_idempotency_key TEXT NOT NULL UNIQUE,
          hold_fingerprint TEXT NOT NULL,
          confirmation_idempotency_key TEXT,
          confirmation_fingerprint TEXT,
          expires_at TIMESTAMPTZ NOT NULL,
          confirmed_at TIMESTAMPTZ,
          released_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          CHECK (end_at > start_at)
        )
      `;
      await s`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_availability_integrity_confirmation_key
        ON availability_integrity_reservations (confirmation_idempotency_key)
        WHERE confirmation_idempotency_key IS NOT NULL
      `;
      await s`
        CREATE INDEX IF NOT EXISTS idx_availability_integrity_resource_slot
        ON availability_integrity_reservations (resource_key, start_at, end_at)
      `;
      await s`
        CREATE INDEX IF NOT EXISTS idx_availability_integrity_expiry
        ON availability_integrity_reservations (state, expires_at)
      `;
    })().catch((error) => {
      _schema = null;
      throw error;
    });
  }
  return _schema;
}

function fail(code: AvailabilityIntegrityError["code"]): never {
  throw new AvailabilityIntegrityError(code);
}

function normalizedKey(value: string, code: "INVALID_RESOURCE_KEY" | "INVALID_IDEMPOTENCY_KEY") {
  const key = value.trim();
  if (!KEY_RE.test(key)) fail(code);
  return key;
}

function normalizedInstant(value: string): string {
  const input = value.trim();
  if (!INSTANT_RE.test(input)) fail("INVALID_TIME_RANGE");
  const date = new Date(input);
  if (!Number.isFinite(date.getTime())) fail("INVALID_TIME_RANGE");
  return date.toISOString();
}

function ttlSeconds(value: number | undefined, fallback: number): number {
  const ttl = value ?? fallback;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_TTL_SECONDS) fail("INVALID_TTL");
  return ttl;
}

function reservationId(value: string): string {
  const id = value.trim();
  if (!UUID_RE.test(id)) fail("INVALID_RESERVATION_ID");
  return id;
}

export function normalizeAvailabilityHoldInput(
  input: CreateAvailabilityHoldInput,
): Required<CreateAvailabilityHoldInput> {
  const resourceKey = normalizedKey(input.resourceKey, "INVALID_RESOURCE_KEY");
  const startAt = normalizedInstant(input.startAt);
  const endAt = normalizedInstant(input.endAt);
  if (endAt <= startAt) fail("INVALID_TIME_RANGE");
  return {
    resourceKey,
    startAt,
    endAt,
    idempotencyKey: normalizedKey(input.idempotencyKey, "INVALID_IDEMPOTENCY_KEY"),
    holdTtlSeconds: ttlSeconds(input.holdTtlSeconds, DEFAULT_HOLD_TTL_SECONDS),
  };
}

export function normalizeAvailabilityConfirmationInput(
  input: ConfirmAvailabilityInput,
): Required<ConfirmAvailabilityInput> {
  return {
    reservationId: reservationId(input.reservationId),
    idempotencyKey: normalizedKey(input.idempotencyKey, "INVALID_IDEMPOTENCY_KEY"),
    confirmationTtlSeconds: ttlSeconds(
      input.confirmationTtlSeconds,
      DEFAULT_CONFIRMATION_TTL_SECONDS,
    ),
  };
}

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function activeState(state: AvailabilityReservationState): boolean {
  return state === "held" || state === "confirmed";
}

function stateAt(row: ReservationRow, now = new Date()): AvailabilityReservationState {
  if (activeState(row.state) && iso(row.expires_at) !== null && new Date(row.expires_at) <= now)
    return "expired";
  return row.state;
}

function mapReservation(row: ReservationRow, now = new Date()): AvailabilityReservation {
  return {
    id: row.id,
    resourceKey: row.resource_key,
    startAt: iso(row.start_at) ?? "",
    endAt: iso(row.end_at) ?? "",
    state: stateAt(row, now),
    expiresAt: iso(row.expires_at) ?? "",
    holdIdempotencyKey: row.hold_idempotency_key,
    confirmedAt: iso(row.confirmed_at),
    releasedAt: iso(row.released_at),
    createdAt: iso(row.created_at) ?? "",
    updatedAt: iso(row.updated_at) ?? "",
  };
}

function holdFingerprint(input: Required<CreateAvailabilityHoldInput>): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        resourceKey: input.resourceKey,
        startAt: input.startAt,
        endAt: input.endAt,
        holdTtlSeconds: input.holdTtlSeconds,
      }),
    )
    .digest("hex");
}

function confirmationFingerprint(input: Required<ConfirmAvailabilityInput>): string {
  return crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

async function lockResource(tx: TransactionSql, resourceKey: string): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`availability:${resourceKey}`}, 0))`;
}

async function databaseNow(tx: TransactionSql): Promise<Date> {
  const [row] = await tx<{ now: Date }[]>`SELECT now() AS now`;
  return new Date(row?.now ?? Date.now());
}

async function expireResource(tx: TransactionSql, resourceKey: string, now: Date): Promise<void> {
  await tx`
    UPDATE availability_integrity_reservations
    SET state = 'expired', updated_at = ${now}
    WHERE resource_key = ${resourceKey}
      AND state IN ('held', 'confirmed')
      AND expires_at <= ${now}
  `;
}

function conflictResult(row: ReservationRow, now: Date): CreateAvailabilityHoldResult {
  return { ok: false, reason: "conflict", reservation: mapReservation(row, now) };
}

/**
 * Create a hold atomically. The resource advisory lock prevents the phantom
 * overlap that a row lock alone cannot prevent when two requests arrive at
 * the same time. The idempotency key is checked in the same transaction.
 */
export async function createAvailabilityHold(
  raw: CreateAvailabilityHoldInput,
): Promise<CreateAvailabilityHoldResult> {
  if (!dbAvailable()) fail("DATABASE_UNAVAILABLE");
  const input = normalizeAvailabilityHoldInput(raw);
  await ensureAvailabilityIntegritySchema();
  const fingerprint = holdFingerprint(input);

  return sql().begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`availability-key:${input.idempotencyKey}`}, 0))`;
    const [previous] = await tx<ReservationRow[]>`
      SELECT * FROM availability_integrity_reservations
      WHERE hold_idempotency_key = ${input.idempotencyKey}
      FOR UPDATE
    `;
    const now = await databaseNow(tx);
    if (previous) {
      if (previous.hold_fingerprint !== fingerprint)
        throw new AvailabilityIntegrityError("IDEMPOTENCY_CONFLICT");
      return { ok: true as const, reservation: mapReservation(previous, now), replayed: true };
    }

    await lockResource(tx, input.resourceKey);
    await expireResource(tx, input.resourceKey, now);
    const [conflict] = await tx<ReservationRow[]>`
      SELECT * FROM availability_integrity_reservations
      WHERE resource_key = ${input.resourceKey}
        AND state IN ('held', 'confirmed')
        AND expires_at > ${now}
        AND start_at < ${input.endAt}::timestamptz
        AND end_at > ${input.startAt}::timestamptz
      ORDER BY start_at
      LIMIT 1
      FOR UPDATE
    `;
    if (conflict) return conflictResult(conflict, now);

    const expiresAt = new Date(now.getTime() + input.holdTtlSeconds * 1000);
    const [created] = await tx<ReservationRow[]>`
      INSERT INTO availability_integrity_reservations
        (resource_key, start_at, end_at, state, hold_idempotency_key,
         hold_fingerprint, expires_at)
      VALUES
        (${input.resourceKey}, ${input.startAt}::timestamptz, ${input.endAt}::timestamptz,
         'held', ${input.idempotencyKey}, ${fingerprint}, ${expiresAt})
      RETURNING *
    `;
    if (!created) throw new Error("AVAILABILITY_HOLD_INSERT_FAILED");
    return { ok: true as const, reservation: mapReservation(created, now), replayed: false };
  });
}

/** Confirm a live hold and replace its hold TTL with a confirmation TTL. */
export async function confirmAvailability(
  raw: ConfirmAvailabilityInput,
): Promise<ConfirmAvailabilityResult> {
  if (!dbAvailable()) fail("DATABASE_UNAVAILABLE");
  const input = normalizeAvailabilityConfirmationInput(raw);
  await ensureAvailabilityIntegritySchema();
  const fingerprint = confirmationFingerprint(input);

  return sql().begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`availability-confirmation:${input.idempotencyKey}`}, 0))`;
    const [replayed] = await tx<ReservationRow[]>`
      SELECT * FROM availability_integrity_reservations
      WHERE confirmation_idempotency_key = ${input.idempotencyKey}
      FOR UPDATE
    `;
    const now = await databaseNow(tx);
    if (replayed) {
      if (replayed.confirmation_fingerprint !== fingerprint)
        return { ok: false as const, reason: "idempotency_conflict" as const, reservation: null };
      return { ok: true as const, reservation: mapReservation(replayed, now), replayed: true };
    }

    const id = reservationId(input.reservationId);
    const [known] = await tx<ReservationRow[]>`
      SELECT * FROM availability_integrity_reservations WHERE id = ${id}::uuid LIMIT 1
    `;
    if (!known) return { ok: false as const, reason: "not_found" as const, reservation: null };
    await lockResource(tx, known.resource_key);
    const [current] = await tx<ReservationRow[]>`
      SELECT * FROM availability_integrity_reservations WHERE id = ${id}::uuid FOR UPDATE
    `;
    if (!current) return { ok: false as const, reason: "not_found" as const, reservation: null };
    const currentState = stateAt(current, now);
    if (currentState === "expired") {
      await tx`
        UPDATE availability_integrity_reservations
        SET state = 'expired', updated_at = ${now}
        WHERE id = ${id}::uuid AND state IN ('held', 'confirmed')
      `;
      return {
        ok: false as const,
        reason: "expired" as const,
        reservation: mapReservation({ ...current, state: "expired", updated_at: now }, now),
      };
    }
    if (currentState === "released")
      return {
        ok: false as const,
        reason: "released" as const,
        reservation: mapReservation(current, now),
      };
    if (currentState === "confirmed")
      return {
        ok: false as const,
        reason: "already_confirmed" as const,
        reservation: mapReservation(current, now),
      };

    const expiresAt = new Date(now.getTime() + input.confirmationTtlSeconds * 1000);
    const [confirmed] = await tx<ReservationRow[]>`
      UPDATE availability_integrity_reservations
      SET state = 'confirmed', expires_at = ${expiresAt},
          confirmation_idempotency_key = ${input.idempotencyKey},
          confirmation_fingerprint = ${fingerprint},
          confirmed_at = ${now}, updated_at = ${now}
      WHERE id = ${id}::uuid AND state = 'held'
      RETURNING *
    `;
    if (!confirmed)
      return {
        ok: false as const,
        reason: "already_confirmed" as const,
        reservation: mapReservation(current, now),
      };
    return { ok: true as const, reservation: mapReservation(confirmed, now), replayed: false };
  });
}

/** Release a hold/confirmation. Releasing twice is a harmless idempotent no-op. */
export async function releaseAvailabilityReservation(
  rawReservationId: string,
): Promise<AvailabilityReservation | null> {
  if (!dbAvailable()) fail("DATABASE_UNAVAILABLE");
  const id = reservationId(rawReservationId);
  await ensureAvailabilityIntegritySchema();
  return sql().begin(async (tx) => {
    const [known] = await tx<ReservationRow[]>`
      SELECT * FROM availability_integrity_reservations WHERE id = ${id}::uuid LIMIT 1
    `;
    if (!known) return null;
    await lockResource(tx, known.resource_key);
    const [current] = await tx<ReservationRow[]>`
      SELECT * FROM availability_integrity_reservations WHERE id = ${id}::uuid FOR UPDATE
    `;
    if (!current) return null;
    const now = await databaseNow(tx);
    if (stateAt(current, now) === "held" || stateAt(current, now) === "confirmed") {
      const [released] = await tx<ReservationRow[]>`
        UPDATE availability_integrity_reservations
        SET state = 'released', released_at = ${now}, updated_at = ${now}
        WHERE id = ${id}::uuid AND state IN ('held', 'confirmed') AND expires_at > ${now}
        RETURNING *
      `;
      if (released) return mapReservation(released, now);
    }
    return mapReservation(current, now);
  });
}

/** Return the durable state of one reservation, including historical expiry. */
export async function getAvailabilityReservation(
  rawReservationId: string,
): Promise<AvailabilityReservation | null> {
  if (!dbAvailable()) return null;
  const id = reservationId(rawReservationId);
  await ensureAvailabilityIntegritySchema();
  const [row] = await sql()<ReservationRow[]>`
    SELECT * FROM availability_integrity_reservations WHERE id = ${id}::uuid LIMIT 1
  `;
  return row ? mapReservation(row) : null;
}

/**
 * Read a slot under the same resource lock used by writes. This makes the
 * returned availability state consistent with a concurrent hold/confirm.
 */
export async function getAvailabilitySlot(
  resourceKey: string,
  startAt: string,
  endAt: string,
): Promise<AvailabilitySlot> {
  if (!dbAvailable()) return { state: "unavailable", reservation: null };
  const input = normalizeAvailabilityHoldInput({
    resourceKey,
    startAt,
    endAt,
    idempotencyKey: "read-slot-0000000",
    holdTtlSeconds: 1,
  });
  await ensureAvailabilityIntegritySchema();
  return sql().begin(async (tx) => {
    const now = await databaseNow(tx);
    await lockResource(tx, input.resourceKey);
    await expireResource(tx, input.resourceKey, now);
    const [row] = await tx<ReservationRow[]>`
      SELECT * FROM availability_integrity_reservations
      WHERE resource_key = ${input.resourceKey}
        AND state IN ('held', 'confirmed')
        AND expires_at > ${now}
        AND start_at < ${input.endAt}::timestamptz
        AND end_at > ${input.startAt}::timestamptz
      ORDER BY start_at
      LIMIT 1
    `;
    if (!row) return { state: "available" as const, reservation: null };
    return {
      state: row.state as "held" | "confirmed",
      reservation: mapReservation(row, now),
    };
  });
}
