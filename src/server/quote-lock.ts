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
  /** Explicit Telegram Stars amount. Never inferred from AED/USD/etc. */
  starsAmount: number | null;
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
  starsInvoiceLink: string | null;
  starsInvoiceExpiresAt: string | null;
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
      | "REFUND_REFERENCE_REQUIRED"
      | "STARS_AMOUNT_REQUIRED"
      | "STARS_PAYMENT_REQUIRED"
      | "STARS_PAYMENT_MISMATCH"
      | "STARS_PAYMENT_REUSED"
      | "STARS_INVOICE_EXPIRED"
      | "REFUND_UNAVAILABLE",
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
  stars_payer_tg_id: number | string | null;
  stars_invoice_payload: string | null;
  stars_invoice_link: string | null;
  stars_invoice_expires_at: Date | string | null;
  stars_payment_charge_id: string | null;
  stars_payment_bound_at: Date | string | null;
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

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
  );
}

// Sorted keys: the snapshot comes back from JSONB with its keys reordered.
export function quoteSnapshotHash(snapshot: QuoteSnapshot): string {
  return fingerprint(canonical(snapshot));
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
    starsAmount?: number | null;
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
  const starsAmount = input.starsAmount ?? null;
  if (
    starsAmount !== null &&
    (!Number.isSafeInteger(starsAmount) || starsAmount < 1 || starsAmount > 100_000)
  )
    fail("INVALID_QUOTE");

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
    starsAmount,
    validUntil: validUntil.toISOString(),
  };
}

export function ensureQuoteSnapshotIntegrity(
  quote: Pick<QuoteLockView, "snapshot" | "snapshotHash">,
): boolean {
  // Older quotes were hashed with keys in insertion order; a row still stored
  // as a string keeps that order when parsed.
  return (
    quoteSnapshotHash(quote.snapshot) === quote.snapshotHash ||
    fingerprint(quote.snapshot) === quote.snapshotHash
  );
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
        stars_payer_tg_id BIGINT,
        stars_invoice_payload TEXT,
        stars_invoice_link TEXT,
        stars_invoice_expires_at TIMESTAMPTZ,
        stars_payment_charge_id TEXT,
        stars_payment_bound_at TIMESTAMPTZ,
        created_by BIGINT NOT NULL,
        updated_by BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (room_id, idempotency_key)
      )
    `;
    await s`ALTER TABLE quote_locks ADD COLUMN IF NOT EXISTS stars_payer_tg_id BIGINT`;
    await s`ALTER TABLE quote_locks ADD COLUMN IF NOT EXISTS stars_invoice_payload TEXT`;
    await s`ALTER TABLE quote_locks ADD COLUMN IF NOT EXISTS stars_invoice_link TEXT`;
    await s`ALTER TABLE quote_locks ADD COLUMN IF NOT EXISTS stars_invoice_expires_at TIMESTAMPTZ`;
    await s`ALTER TABLE quote_locks ADD COLUMN IF NOT EXISTS stars_payment_charge_id TEXT`;
    await s`ALTER TABLE quote_locks ADD COLUMN IF NOT EXISTS stars_payment_bound_at TIMESTAMPTZ`;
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
    await s`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_quote_locks_stars_charge
      ON quote_locks (stars_payment_charge_id)
      WHERE stars_payment_charge_id IS NOT NULL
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

// The snapshot is written with JSON.stringify, which Postgres stores as a JSON
// string and returns as text; parse it so callers always get the object.
function parsedRow(row: QuoteRow | undefined): QuoteRow | undefined {
  if (!row || typeof row.snapshot !== "string") return row;
  return { ...row, snapshot: JSON.parse(row.snapshot) as QuoteSnapshot };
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
    starsInvoiceLink: row.stars_invoice_link,
    starsInvoiceExpiresAt: iso(row.stars_invoice_expires_at),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
  if (!ensureQuoteSnapshotIntegrity(quote)) fail("INVALID_QUOTE");
  return quote;
}

async function roomForActor(
  roomId: string,
  actor: QuoteActor,
  // Settling money that already moved (recording a charge, refunding it,
  // closing the quote) must still work once the room is cancelled or done;
  // only new commercial steps need an open room.
  opts: { allowClosed?: boolean } = {},
): Promise<RequestRoomView> {
  const room = await getRequestRoom(roomId, actor);
  if (!room) fail("NOT_FOUND");
  if (!opts.allowClosed && (room.state === "cancelled" || room.state === "completed"))
    fail("QUOTE_NOT_READY");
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
      refunded_at, stars_payer_tg_id, stars_invoice_payload, stars_invoice_link,
      stars_invoice_expires_at, stars_payment_charge_id, stars_payment_bound_at,
      created_by, updated_by, created_at, updated_at
    FROM quote_locks WHERE id = ${quoteId}::uuid ${lock ? tx`FOR UPDATE` : tx``}
    LIMIT 1`;
  return parsedRow(row) ?? null;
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
      refunded_at, stars_payer_tg_id, stars_invoice_payload, stars_invoice_link,
      stars_invoice_expires_at, stars_payment_charge_id, stars_payment_bound_at,
      created_by, updated_by, created_at, updated_at
    FROM quote_locks WHERE room_id = ${roomId}::uuid
    ORDER BY created_at DESC LIMIT 1 ${lock ? tx`FOR UPDATE` : tx``}`;
  return parsedRow(row) ?? null;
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
      metadata: sql().json({ reason: "valid_until_elapsed" } as never),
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
  input: {
    lines: readonly QuoteLine[];
    amountMinor: number;
    currency: string;
    starsAmount?: number | null;
    validUntil: string;
  },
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
        refunded_at, stars_payer_tg_id, stars_invoice_payload, stars_invoice_link,
        stars_invoice_expires_at, stars_payment_charge_id, stars_payment_bound_at,
        created_by, updated_by, created_at, updated_at
      FROM quote_locks WHERE room_id = ${roomId}::uuid AND idempotency_key = ${key} LIMIT 1`;
    if (existing) {
      if (existing.snapshot_hash !== snapshotHash) fail("IDEMPOTENCY_CONFLICT");
      return { quote: mapQuote(parsedRow(existing)!, "manager"), replayed: true };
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
        snapshot: sql().json(snapshot as never),
        snapshot_hash: snapshotHash,
        created_by: managerId,
        updated_by: managerId,
      })}
      RETURNING id, room_id, state, version, snapshot, snapshot_hash,
        payment_reference_hash, payment_reference_last4, payment_bound_at,
        refund_reference_hash, refund_reference_last4, refund_requested_at,
        refunded_at, stars_payer_tg_id, stars_invoice_payload, stars_invoice_link,
        stars_invoice_expires_at, stars_payment_charge_id, stars_payment_bound_at,
        created_by, updated_by, created_at, updated_at`;
    await tx`
      INSERT INTO quote_lock_events ${tx({
        quote_id: row.id,
        idempotency_key: `create:${key}`,
        fingerprint: fingerprint({ snapshotHash, key }),
        from_state: "locked",
        to_state: "locked",
        actor_tg_id: managerId,
        event: "created",
        metadata: sql().json({
          snapshotHash,
          sourceRoomVersion: snapshot.sourceRoomVersion,
        } as never),
      })}`;
    return { quote: mapQuote(parsedRow(row)!, "manager"), replayed: false };
  });
}

export type QuoteStarsPaymentContext = {
  quote: QuoteLockView;
  payerTgId: number;
  invoicePayload: string | null;
  invoiceLink: string | null;
  invoiceExpiresAt: string | null;
  chargeId: string | null;
};

/** Internal payment context. Raw charge ids never leave server-side code. */
/**
 * Whether a Stars payment for this quote may still go through: the quote is
 * open, nothing is charged for it yet, and the invoice is the current one.
 * Invoice links stay payable after a quote is paid, so without this check a
 * second tap would charge the guest again and only fail after the money moved.
 */
export async function quoteStarsPayable(quoteId: string, invoicePayload: string): Promise<boolean> {
  if (!dbAvailable()) return false;
  await ensureQuoteLockSchema();
  const row = await quoteRow(sql(), quoteId);
  if (
    !row ||
    !(row.state === "locked" || row.state === "payment_pending") ||
    row.stars_payment_charge_id ||
    row.stars_invoice_payload !== invoicePayload
  )
    return false;
  // A cancelled or finished room takes no money, even through an old invoice.
  const [room] = await sql()<{ state: string }[]>`
    SELECT state FROM request_rooms WHERE id = ${row.room_id}::uuid`;
  return !!room && room.state !== "cancelled" && room.state !== "completed";
}

export async function getQuoteStarsPaymentContext(
  quoteId: string,
  actor: QuoteActor,
): Promise<QuoteStarsPaymentContext> {
  await ensureQuoteLockSchema();
  const row = await quoteRow(sql(), quoteId);
  if (!row) fail("NOT_FOUND");
  await roomForActor(row.room_id, actor, { allowClosed: true });
  const [owner] = await sql()<{ actor_tg_id: number | string }[]>`
    SELECT actor_tg_id FROM request_rooms WHERE id = ${row.room_id}::uuid LIMIT 1`;
  if (!owner) fail("NOT_FOUND");
  return {
    quote: mapQuote(row, actor.role),
    payerTgId: Number(owner.actor_tg_id),
    invoicePayload: row.stars_invoice_payload,
    invoiceLink: row.stars_invoice_link,
    invoiceExpiresAt: iso(row.stars_invoice_expires_at),
    chargeId: row.stars_payment_charge_id,
  };
}

export async function saveQuoteStarsInvoice(
  quoteId: string,
  managerId: number,
  input: { payerTgId: number; payload: string; link: string; expiresAt: string },
  keyInput: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  await ensureQuoteLockSchema();
  const row = await quoteRow(sql(), quoteId);
  if (!row) fail("NOT_FOUND");
  await roomForActor(row.room_id, { id: managerId, role: "manager" });
  const key = idempotencyKey(keyInput);
  const expiresAt = new Date(input.expiresAt);
  if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now())
    fail("STARS_INVOICE_EXPIRED");
  return await sql().begin(async (tx) => {
    const existingEvent = await eventFor(tx, quoteId, key);
    const locked = await quoteRow(tx, quoteId, true);
    if (!locked) fail("NOT_FOUND");
    const fresh = await expireIfNeeded(tx, locked);
    const eventFingerprint = fingerprint({
      payerTgId: input.payerTgId,
      payload: input.payload,
      link: input.link,
      expiresAt: expiresAt.toISOString(),
    });
    if (existingEvent) {
      if (existingEvent.fingerprint !== eventFingerprint) fail("IDEMPOTENCY_CONFLICT");
      return { quote: mapQuote(fresh, "manager"), replayed: true };
    }
    if (fresh.state === "expired") fail("QUOTE_EXPIRED");
    if (fresh.state !== "locked" && fresh.state !== "payment_pending") fail("INVALID_STATE");
    if (fresh.snapshot.starsAmount === null || fresh.snapshot.starsAmount === undefined)
      fail("STARS_AMOUNT_REQUIRED");
    await tx`
      UPDATE quote_locks SET stars_payer_tg_id = ${input.payerTgId},
        stars_invoice_payload = ${input.payload}, stars_invoice_link = ${input.link},
        stars_invoice_expires_at = ${expiresAt.toISOString()}, updated_by = ${managerId}, updated_at = now()
      WHERE id = ${quoteId}::uuid`;
    await tx`
      INSERT INTO quote_lock_events ${tx({
        quote_id: quoteId,
        idempotency_key: key,
        fingerprint: eventFingerprint,
        from_state: fresh.state,
        to_state: fresh.state,
        actor_tg_id: managerId,
        event: "stars_invoice_created",
        metadata: sql().json({
          payerTgId: input.payerTgId,
          expiresAt: expiresAt.toISOString(),
        } as never),
      })}`;
    const updated = await quoteRow(tx, quoteId, true);
    if (!updated) fail("NOT_FOUND");
    return { quote: mapQuote(updated, "manager"), replayed: false };
  });
}

export async function bindQuoteStarsPayment(
  quoteId: string,
  payerTgId: number,
  input: { currency: string; totalAmount: number; chargeId: string },
  keyInput: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  await ensureQuoteLockSchema();
  const row = await quoteRow(sql(), quoteId);
  if (!row) fail("NOT_FOUND");
  // The Stars are already charged: record it even if the room was closed in
  // the meantime, or the payment could never be refunded from the app.
  await roomForActor(row.room_id, { id: payerTgId, role: "client" }, { allowClosed: true });
  const key = idempotencyKey(keyInput);
  const chargeId = input.chargeId.trim();
  if (!chargeId) fail("STARS_PAYMENT_REQUIRED");
  const referenceHash = quoteReferenceHash(chargeId);
  const payloadFingerprint = fingerprint({
    payerTgId,
    currency: input.currency,
    totalAmount: input.totalAmount,
    referenceHash,
  });
  return await sql().begin(async (tx) => {
    const existingEvent = await eventFor(tx, quoteId, key);
    const locked = await quoteRow(tx, quoteId, true);
    if (!locked) fail("NOT_FOUND");
    const fresh = await expireIfNeeded(tx, locked);
    if (existingEvent) {
      if (existingEvent.fingerprint !== payloadFingerprint) fail("IDEMPOTENCY_CONFLICT");
      return { quote: mapQuote(fresh, "client"), replayed: true };
    }
    if (fresh.stars_payment_charge_id === chargeId && fresh.state === "paid")
      return { quote: mapQuote(fresh, "client"), replayed: true };
    if (fresh.stars_payment_charge_id || fresh.payment_reference_hash === referenceHash)
      fail("STARS_PAYMENT_REUSED");
    // A charge already bound to another quote is a reuse, not a database error.
    const [boundElsewhere] = await tx`
      SELECT 1 FROM quote_locks
      WHERE id <> ${quoteId}::uuid
        AND (stars_payment_charge_id = ${chargeId} OR payment_reference_hash = ${referenceHash})
      LIMIT 1`;
    if (boundElsewhere) fail("STARS_PAYMENT_REUSED");
    if (fresh.state === "expired") fail("QUOTE_EXPIRED");
    if (fresh.state !== "locked" && fresh.state !== "payment_pending") fail("INVALID_STATE");
    if (
      input.currency !== "XTR" ||
      fresh.snapshot.starsAmount === null ||
      fresh.snapshot.starsAmount === undefined ||
      input.totalAmount !== fresh.snapshot.starsAmount
    )
      fail("STARS_PAYMENT_MISMATCH");
    if (fresh.stars_payer_tg_id !== null && Number(fresh.stars_payer_tg_id) !== payerTgId)
      fail("STARS_PAYMENT_MISMATCH");
    await tx`
      UPDATE quote_locks SET state = 'paid', version = version + 1, updated_by = ${payerTgId},
        payment_reference_hash = ${referenceHash}, payment_reference_last4 = ${referenceLast4(chargeId)},
        payment_bound_at = now(), stars_payer_tg_id = ${payerTgId},
        stars_payment_charge_id = ${chargeId}, stars_payment_bound_at = now(), updated_at = now()
      WHERE id = ${quoteId}::uuid AND version = ${fresh.version}`;
    await tx`
      INSERT INTO quote_lock_events ${tx({
        quote_id: quoteId,
        idempotency_key: key,
        fingerprint: payloadFingerprint,
        from_state: fresh.state,
        to_state: "paid",
        actor_tg_id: payerTgId,
        event: "stars_payment_bound",
        metadata: sql().json({ totalAmount: input.totalAmount, currency: input.currency } as never),
      })}`;
    const updated = await quoteRow(tx, quoteId, true);
    if (!updated) fail("NOT_FOUND");
    return { quote: mapQuote(updated, "client"), replayed: false };
  });
}

export async function markQuoteStarsRefunded(
  quoteId: string,
  actorId: number,
  chargeId: string,
  keyInput: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  await ensureQuoteLockSchema();
  const row = await quoteRow(sql(), quoteId);
  if (!row) fail("NOT_FOUND");
  const key = idempotencyKey(keyInput);
  const normalizedCharge = chargeId.trim();
  if (!normalizedCharge) fail("REFUND_UNAVAILABLE");
  const payloadFingerprint = fingerprint({ chargeId: normalizedCharge });
  return await sql().begin(async (tx) => {
    const existingEvent = await eventFor(tx, quoteId, key);
    const locked = await quoteRow(tx, quoteId, true);
    if (!locked) fail("NOT_FOUND");
    if (existingEvent) {
      if (existingEvent.fingerprint !== payloadFingerprint) fail("IDEMPOTENCY_CONFLICT");
      return { quote: mapQuote(locked, "manager"), replayed: true };
    }
    if (locked.stars_payment_charge_id !== normalizedCharge) fail("REFUND_UNAVAILABLE");
    if (locked.state === "refunded") return { quote: mapQuote(locked, "manager"), replayed: true };
    if (locked.state !== "paid" && locked.state !== "refund_pending") fail("INVALID_STATE");
    if (locked.state === "paid") {
      await tx`
        UPDATE quote_locks SET state = 'refund_pending', version = version + 1,
          refund_requested_at = COALESCE(refund_requested_at, now()), updated_by = ${actorId}, updated_at = now()
        WHERE id = ${quoteId}::uuid AND version = ${locked.version}`;
      await tx`
        INSERT INTO quote_lock_events ${tx({
          quote_id: quoteId,
          idempotency_key: `refund-request:${key}`,
          fingerprint: fingerprint({ chargeId: normalizedCharge, phase: "requested" }),
          from_state: "paid",
          to_state: "refund_pending",
          actor_tg_id: actorId,
          event: "stars_refund_requested",
          metadata: sql().json({ source: "telegram_refunded_payment" } as never),
        })}`;
    }
    const current = (await quoteRow(tx, quoteId, true)) ?? fail("NOT_FOUND");
    await tx`
      UPDATE quote_locks SET state = 'refunded', version = version + 1,
        refund_reference_hash = ${quoteReferenceHash(normalizedCharge, "REFUND_REFERENCE_REQUIRED")},
        refund_reference_last4 = ${referenceLast4(normalizedCharge)}, refunded_at = now(),
        updated_by = ${actorId}, updated_at = now()
      WHERE id = ${quoteId}::uuid AND version = ${current.version}`;
    await tx`
      INSERT INTO quote_lock_events ${tx({
        quote_id: quoteId,
        idempotency_key: key,
        fingerprint: payloadFingerprint,
        from_state: "refund_pending",
        to_state: "refunded",
        actor_tg_id: actorId,
        event: "stars_refund_completed",
        metadata: sql().json({ source: "telegram_stars" } as never),
      })}`;
    const updated = await quoteRow(tx, quoteId, true);
    if (!updated) fail("NOT_FOUND");
    return { quote: mapQuote(updated, "manager"), replayed: false };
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
  await roomForActor(initial.room_id, actor, {
    allowClosed:
      to === "refund_pending" || to === "refunded" || to === "cancelled" || to === "expired",
  });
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
        metadata: sql().json(metadata as never),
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
  expectedRoomId?: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  await ensureQuoteLockSchema();
  const row = await quoteRow(sql(), quoteId);
  if (!row) fail("NOT_FOUND");
  if (expectedRoomId && row.room_id !== expectedRoomId) fail("NOT_FOUND");
  return transitionQuote(
    quoteId,
    { id: clientId, role: "client" },
    "payment_pending",
    key,
    "payment_requested",
  );
}
