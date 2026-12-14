import { createHash } from "node:crypto";
import { sealedContact } from "./lead-contact-seal";
import type { Sql, TransactionSql } from "postgres";
import { dbAvailable, ensureSchema, sql } from "./db";
import { changeLeadStatus } from "./inquiry";
import { notifyAdminsQueued } from "./inquiry";
import { webAppUrl } from "./webapp-url";
import { escapeHtml } from "./html";
import { ensureCalendarSchema, getBusyDays } from "./calendar";
import {
  confirmAvailability,
  createAvailabilityHold,
  ensureAvailabilityIntegritySchema,
  getAvailabilityReservation,
  releaseAvailabilityReservation,
  type AvailabilityReservation,
} from "./availability-integrity";
import { getCity } from "@/lib/cities";
import { addDays, isDayKey } from "@/lib/calendar";
import { FRESH_DAYS } from "@/lib/freshness";
import {
  planMultiCityItinerary,
  type MultiCityPlannerInput,
  type MultiCityPlannerResult,
} from "./multi-city-planner";
import {
  listEffectiveProfileServicesWithDatabase,
  ensureProfileServicesSchema,
} from "./profile-services";
import { toServiceContractItem, type ServiceContractItem } from "@/lib/profile-services";

/**
 * Private Request Room is deliberately a thin workflow around the existing
 * lead. It owns the durable snapshot and commitment evidence, while lead
 * status remains the operational fallback visible to the existing admin bot.
 */

export const REQUEST_ROOM_STATES = [
  "received",
  "clarification",
  "matching",
  "availability",
  "quote",
  "payment",
  "confirmed",
  "completed",
  "cancelled",
] as const;

export type RequestRoomState = (typeof REQUEST_ROOM_STATES)[number];

export type RequestRoomRole = "client" | "manager";

export const REQUEST_ROOM_TRANSITIONS: Record<RequestRoomState, readonly RequestRoomState[]> = {
  received: ["clarification", "matching", "cancelled"],
  clarification: ["matching", "cancelled"],
  matching: ["clarification", "availability", "cancelled"],
  availability: ["matching", "quote", "cancelled"],
  quote: ["availability", "payment", "cancelled"],
  payment: ["quote", "confirmed", "cancelled"],
  confirmed: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

/** States in which the guest (or a manager) may still change the itinerary. */
export const ITINERARY_EDITABLE_STATES: ReadonlySet<RequestRoomState> = new Set([
  "received",
  "clarification",
  "matching",
  "availability",
]);

export type RequestSnapshot = {
  profileId: string | null;
  profileName: string;
  city: string;
  date: string | null;
  duration: string | null;
  language: string | null;
  notes: string | null;
  locale: "ru" | "en" | "ar";
  /** Optional explicit, timezone-aware itinerary. Availability is never stored here. */
  itinerary?: MultiCityPlannerInput | null;
};

export type CommitmentConditions = {
  city: string | null;
  date: string | null;
  duration: string | null;
  availability: "unconfirmed" | "confirmed" | "unavailable";
  amountMinor: number | null;
  currency: string | null;
  paymentReference: string | null;
  paymentVerifiedAt: string | null;
  validUntil: string | null;
  notes: string | null;
  /** Explicit manager review of a concierge-required itinerary; not an availability claim. */
  plannerAcknowledged: boolean;
  /** Binds a commitment to the exact itinerary it was reviewed against. */
  plannerSnapshotHash: string | null;
  /** Immutable service terms copied from the profile catalogue at commitment time. */
  serviceContract: ServiceContractItem[];
};

export type CommitmentDiff = Record<
  keyof CommitmentConditions,
  | {
      before: string | number | boolean | ServiceContractItem[] | null;
      after: string | number | boolean | ServiceContractItem[] | null;
    }
  | undefined
>;

export type RequestRoomCommitment = CommitmentConditions & {
  version: number;
  status: "active" | "superseded";
  diff: CommitmentDiff;
  createdAt: string;
};

export type RequestRoomAvailabilityHoldState =
  "preparing" | "held" | "confirming" | "confirmed" | "released" | "expired";

/**
 * A room-level view of the per-leg availability reservations. Reservation ids
 * and resource keys stay server-side; the client only needs the durable group
 * state and its expiry to render a trustworthy next action.
 */
export type RequestRoomAvailabilityHold = {
  id: string;
  state: RequestRoomAvailabilityHoldState;
  commitmentVersion: number;
  legCount: number;
  expiresAt: string;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type RequestRoomView = {
  id: string;
  leadId: string;
  state: RequestRoomState;
  version: number;
  snapshot: RequestSnapshot;
  createdAt: string;
  updatedAt: string;
  currentCommitmentVersion: number | null;
  commitments: RequestRoomCommitment[];
  planner: MultiCityPlannerResult | null;
  availabilityHold: RequestRoomAvailabilityHold | null;
};

/** Do not expose manager payment verification references to a client. */
export function clientRequestRoomView(room: RequestRoomView): RequestRoomView {
  return {
    ...room,
    commitments: room.commitments.map((commitment) => {
      const safeDiff = { ...commitment.diff, paymentReference: undefined };
      return { ...commitment, paymentReference: null, diff: safeDiff };
    }),
  };
}

type Actor = { id: number; role: RequestRoomRole };

export class RequestRoomError extends Error {
  constructor(
    public readonly code:
      | "DATABASE_UNAVAILABLE"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "IDEMPOTENCY_CONFLICT"
      | "CONCURRENT_UPDATE"
      | "INVALID_TRANSITION"
      | "STALE_QUOTE"
      | "COMMITMENT_REQUIRED"
      | "PAYMENT_CONFIRMATION_REQUIRED"
      | "INVALID_COMMITMENT"
      | "AVAILABILITY_CONFLICT"
      | "AVAILABILITY_HOLD_REQUIRED"
      | "AVAILABILITY_HOLD_STALE"
      | "AVAILABILITY_HOLD_CONFLICT"
      | "AVAILABILITY_HOLD_IN_PROGRESS"
      | "AVAILABILITY_HOLD_NOT_FOUND"
      | "PLANNER_CONFLICT"
      | "PLANNER_NEEDS_CONCIERGE"
      | "INVALID_ITINERARY"
      | "PLANNER_COMMITMENT_STALE"
      | "PAYMENT_IN_PROGRESS",
  ) {
    super(code);
    this.name = "RequestRoomError";
  }
}

type RoomRow = {
  id: string;
  lead_id: string;
  actor_tg_id: number | string;
  state: RequestRoomState;
  version: number;
  snapshot: RequestSnapshot;
  current_commitment_version: number | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type CommitmentRow = {
  room_id: string;
  version: number;
  status: "active" | "superseded";
  conditions: CommitmentConditions;
  diff: CommitmentDiff;
  created_by: number | string;
  created_at: Date | string;
};

type AvailabilityHoldRow = {
  id: string;
  room_id: string;
  state: RequestRoomAvailabilityHoldState;
  idempotency_key: string;
  fingerprint: string;
  confirmation_key: string | null;
  confirmation_fingerprint: string | null;
  commitment_version: number;
  commitment_hash: string;
  planner_snapshot_hash: string;
  room_version: number;
  reservation_keys: string[] | string;
  reservation_ids: string[] | string;
  leg_snapshots: Array<{ citySlug: string; startAt: string; endAt: string }> | string;
  expires_at: Date | string;
  confirmed_at: Date | string | null;
  released_at: Date | string | null;
  created_by: number | string;
  created_at: Date | string;
  updated_at: Date | string;
};

let schemaReady: Promise<void> | null = null;

export function requestRoomEnabled(): boolean {
  // Production is opt-in. Local/test environments stay usable unless the
  // operator explicitly disables the slice.
  if (process.env.REQUEST_ROOM_ENABLED === "0") return false;
  if (process.env.NODE_ENV === "production") return process.env.REQUEST_ROOM_ENABLED === "1";
  return true;
}

export function ensureRequestRoomSchema(): Promise<void> {
  if (!dbAvailable()) throw new RequestRoomError("DATABASE_UNAVAILABLE");
  schemaReady ??= (async () => {
    await ensureSchema();
    await ensureAvailabilityIntegritySchema();
    await ensureCalendarSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS request_rooms (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
        actor_tg_id BIGINT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('received', 'clarification', 'matching', 'availability', 'quote', 'payment', 'confirmed', 'completed', 'cancelled')),
        version INT NOT NULL DEFAULT 1 CHECK (version > 0),
        idempotency_key TEXT NOT NULL,
        snapshot JSONB NOT NULL,
        current_commitment_version INT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (actor_tg_id, idempotency_key)
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_request_rooms_actor ON request_rooms(actor_tg_id, updated_at DESC)`;
    await s`CREATE INDEX IF NOT EXISTS idx_request_rooms_lead ON request_rooms(lead_id)`;
    await s`
      CREATE TABLE IF NOT EXISTS request_room_events (
        id BIGSERIAL PRIMARY KEY,
        room_id UUID NOT NULL REFERENCES request_rooms(id) ON DELETE CASCADE,
        idempotency_key TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        from_state TEXT NOT NULL,
        to_state TEXT NOT NULL,
        actor_tg_id BIGINT NOT NULL,
        actor_role TEXT NOT NULL CHECK (actor_role IN ('client', 'manager')),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (room_id, idempotency_key)
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_request_room_events_room ON request_room_events(room_id, created_at DESC)`;
    await s`
      CREATE TABLE IF NOT EXISTS request_room_commitments (
        room_id UUID NOT NULL REFERENCES request_rooms(id) ON DELETE CASCADE,
        version INT NOT NULL CHECK (version > 0),
        status TEXT NOT NULL CHECK (status IN ('active', 'superseded')),
        idempotency_key TEXT NOT NULL,
        conditions JSONB NOT NULL,
        diff JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_by BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (room_id, version),
        UNIQUE (room_id, idempotency_key)
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_request_room_commitments_room ON request_room_commitments(room_id, version DESC)`;
    await s`
      CREATE TABLE IF NOT EXISTS request_room_availability_holds (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        room_id UUID NOT NULL REFERENCES request_rooms(id) ON DELETE CASCADE,
        state TEXT NOT NULL CHECK (state IN ('preparing', 'held', 'confirming', 'confirmed', 'released', 'expired')),
        idempotency_key TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        confirmation_key TEXT,
        confirmation_fingerprint TEXT,
        commitment_version INT NOT NULL CHECK (commitment_version > 0),
        commitment_hash TEXT NOT NULL,
        planner_snapshot_hash TEXT NOT NULL,
        room_version INT NOT NULL CHECK (room_version > 0),
        reservation_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
        reservation_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        leg_snapshots JSONB NOT NULL DEFAULT '[]'::jsonb,
        expires_at TIMESTAMPTZ NOT NULL,
        confirmed_at TIMESTAMPTZ,
        released_at TIMESTAMPTZ,
        created_by BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (room_id, idempotency_key)
      )
    `;
    await s`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_request_room_active_availability_hold
      ON request_room_availability_holds(room_id)
      WHERE state IN ('preparing', 'held', 'confirming', 'confirmed')
    `;
    await s`
      CREATE INDEX IF NOT EXISTS idx_request_room_availability_holds_room
      ON request_room_availability_holds(room_id, created_at DESC)
    `;
    await s`
      CREATE TABLE IF NOT EXISTS request_room_analytics (
        id BIGSERIAL PRIMARY KEY,
        room_id UUID NOT NULL REFERENCES request_rooms(id) ON DELETE CASCADE,
        event TEXT NOT NULL,
        state TEXT NOT NULL,
        city TEXT,
        source TEXT NOT NULL DEFAULT 'mini_app',
        latency_ms INT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_request_room_analytics_created ON request_room_analytics(created_at DESC)`;
    // Rows written before the sqlJson fix hold double-encoded JSON strings.
    await s`UPDATE request_rooms SET snapshot = (snapshot #>> '{}')::jsonb WHERE jsonb_typeof(snapshot) = 'string'`;
    await s`UPDATE request_room_events SET metadata = (metadata #>> '{}')::jsonb WHERE jsonb_typeof(metadata) = 'string'`;
    await s`
      UPDATE request_room_commitments
      SET conditions = CASE WHEN jsonb_typeof(conditions) = 'string' THEN (conditions #>> '{}')::jsonb ELSE conditions END,
          diff = CASE WHEN jsonb_typeof(diff) = 'string' THEN (diff #>> '{}')::jsonb ELSE diff END
      WHERE jsonb_typeof(conditions) = 'string' OR jsonb_typeof(diff) = 'string'`;
    await s`
      UPDATE request_room_availability_holds
      SET reservation_keys = CASE WHEN jsonb_typeof(reservation_keys) = 'string' THEN (reservation_keys #>> '{}')::jsonb ELSE reservation_keys END,
          reservation_ids = CASE WHEN jsonb_typeof(reservation_ids) = 'string' THEN (reservation_ids #>> '{}')::jsonb ELSE reservation_ids END,
          leg_snapshots = CASE WHEN jsonb_typeof(leg_snapshots) = 'string' THEN (leg_snapshots #>> '{}')::jsonb ELSE leg_snapshots END
      WHERE jsonb_typeof(reservation_keys) = 'string' OR jsonb_typeof(reservation_ids) = 'string' OR jsonb_typeof(leg_snapshots) = 'string'`;
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

/** A quote on the room is being paid, is paid or is being refunded. */
async function moneyInFlight(tx: TransactionSql, roomId: string): Promise<boolean> {
  const [t] = await tx<{ t: string | null }[]>`SELECT to_regclass('quote_locks')::text AS t`;
  if (!t?.t) return false;
  const [row] = await tx`
    SELECT 1 FROM quote_locks
    WHERE room_id = ${roomId}::uuid AND state IN ('payment_pending', 'paid', 'refund_pending')
    LIMIT 1`;
  return !!row;
}

function fail(code: ConstructorParameters<typeof RequestRoomError>[0]): never {
  throw new RequestRoomError(code);
}

function iso(value: Date | string): string {
  return new Date(value).toISOString();
}

function asIdempotencyKey(value: string): string {
  const key = value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(key)) fail("IDEMPOTENCY_CONFLICT");
  return key;
}

// Keys are sorted: Postgres JSONB does not keep key order, so a snapshot read
// back from the database must hash the same as the one that was written.
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  );
}

function hashPayload(payload: unknown): string {
  return createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

/** A hold left in "preparing" this long belongs to a process that died. */
const PREPARING_STALE_MS = 60_000;

// JSONB values go to postgres.js as JSON, not as a pre-serialized string:
// a string bound to a jsonb parameter is stored as a JSON *string* scalar,
// which left room snapshots unreadable (snapshot.city undefined).
function sqlJson(value: unknown) {
  return sql().json(value as never);
}

/** Read a JSONB object, including rows written as a JSON string before the fix. */
function jsonObject<T>(value: T | string | null | undefined): T {
  if (typeof value !== "string") return (value ?? {}) as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return {} as T;
  }
}

function jsonArray<T>(value: T[] | string | null | undefined): T[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function commitmentBinding(commitment: RequestRoomCommitment): string {
  return hashPayload({
    version: commitment.version,
    city: commitment.city,
    date: commitment.date,
    duration: commitment.duration,
    availability: commitment.availability,
    amountMinor: commitment.amountMinor,
    currency: commitment.currency,
    paymentReference: commitment.paymentReference,
    paymentVerifiedAt: commitment.paymentVerifiedAt,
    validUntil: commitment.validUntil,
    notes: commitment.notes,
    plannerAcknowledged: commitment.plannerAcknowledged,
    plannerSnapshotHash: commitment.plannerSnapshotHash,
    serviceContract: commitment.serviceContract,
  });
}

function holdLegSnapshots(planner: MultiCityPlannerResult) {
  return planner.legs.map((leg) => ({
    citySlug: leg.citySlug,
    startAt: leg.startAt,
    endAt: leg.endAt,
  }));
}

function availabilityResourceKey(profileId: string, citySlug: string): string {
  return `profile:${profileId}:city:${citySlug}`;
}

function localDatePart(value: string): string {
  return value.slice(0, 10);
}

function itineraryDays(planner: MultiCityPlannerResult): string[] {
  const days = new Set<string>();
  for (const leg of planner.legs) {
    let day = localDatePart(leg.startAt);
    const end = localDatePart(leg.endAt);
    let guard = 0;
    while (isDayKey(day) && day <= end && guard++ < 370) {
      days.add(day);
      day = addDays(day, 1);
    }
  }
  return [...days].sort();
}

function reservationKeysFor(roomId: string, idempotencyKey: string, count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => `room-hold-${hashPayload({ roomId, idempotencyKey, index }).slice(0, 48)}`,
  );
}

function confirmationKeysFor(groupId: string, idempotencyKey: string, count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => `room-confirm-${hashPayload({ groupId, idempotencyKey, index }).slice(0, 40)}`,
  );
}

function plannerForSnapshot(snapshot: RequestSnapshot): MultiCityPlannerResult | null {
  const itinerary = snapshot.itinerary;
  if (!itinerary) return null;
  if (!Array.isArray(itinerary.legs)) {
    return {
      status: "invalid",
      availability: "not_checked",
      legs: [],
      citySlugs: [],
      issues: [],
      rescue: { available: false, actions: [] },
    };
  }
  return planMultiCityItinerary(itinerary);
}

function plannerSnapshotHash(snapshot: RequestSnapshot): string | null {
  return snapshot.itinerary ? hashPayload(snapshot.itinerary) : null;
}

function mapAvailabilityHold(
  row: AvailabilityHoldRow,
  state: RequestRoomAvailabilityHoldState = row.state,
  expiresAt = row.expires_at,
): RequestRoomAvailabilityHold {
  return {
    id: row.id,
    state,
    commitmentVersion: row.commitment_version,
    legCount: jsonArray(row.leg_snapshots).length,
    expiresAt: iso(expiresAt),
    confirmedAt: row.confirmed_at ? iso(row.confirmed_at) : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

async function availabilityHoldWithTx(
  tx: Sql | TransactionSql,
  roomId: string,
  lock = false,
): Promise<{ row: AvailabilityHoldRow; view: RequestRoomAvailabilityHold } | null> {
  const rows = await tx<AvailabilityHoldRow[]>`
    SELECT id, room_id, state, idempotency_key, fingerprint,
      confirmation_key, confirmation_fingerprint, commitment_version,
      commitment_hash, planner_snapshot_hash, room_version,
      reservation_keys, reservation_ids, leg_snapshots, expires_at,
      confirmed_at, released_at, created_by, created_at, updated_at
    FROM request_room_availability_holds
    WHERE room_id = ${roomId}::uuid
    ORDER BY created_at DESC
    LIMIT 1
    ${lock ? tx`FOR UPDATE` : tx``}`;
  const row = rows[0];
  if (!row) return null;

  const reservationIds = jsonArray<string>(row.reservation_ids);
  let state = row.state;
  let expiresAt: Date | string = row.expires_at;
  if (["held", "confirming", "confirmed"].includes(state) && reservationIds.length) {
    const [summary] = await tx<
      {
        total: number;
        live: number;
        min_expires_at: Date | string | null;
      }[]
    >`
      SELECT
        count(r.id)::int AS total,
        count(r.id) FILTER (
          WHERE r.state IN ('held', 'confirmed') AND r.expires_at > now()
        )::int AS live,
        min(r.expires_at) FILTER (
          WHERE r.state IN ('held', 'confirmed') AND r.expires_at > now()
        ) AS min_expires_at
      FROM jsonb_array_elements_text(${sqlJson(reservationIds)}) AS requested(id)
      LEFT JOIN availability_integrity_reservations r ON r.id = requested.id::uuid`;
    if (
      (summary?.total ?? 0) !== reservationIds.length ||
      (summary?.live ?? 0) !== reservationIds.length
    ) {
      state = "expired";
    }
    if (summary?.min_expires_at) expiresAt = summary.min_expires_at;
  } else if (
    ["held", "confirming", "confirmed"].includes(state) &&
    new Date(row.expires_at) <= new Date()
  ) {
    state = "expired";
  } else if (state === "preparing" && new Date(row.expires_at) <= new Date()) {
    state = "expired";
  }
  return { row, view: mapAvailabilityHold(row, state, expiresAt) };
}

function activeCommitment(room: RequestRoomView): RequestRoomCommitment | null {
  return room.commitments.find((commitment) => commitment.status === "active") ?? null;
}

function assertAvailabilityBinding(room: RequestRoomView): {
  planner: MultiCityPlannerResult;
  profileId: string;
  commitment: RequestRoomCommitment;
  plannerHash: string;
  commitmentHash: string;
} {
  const planner = room.planner;
  if (!planner || !room.snapshot.profileId) fail("AVAILABILITY_HOLD_CONFLICT");
  if (planner.status === "conflict" || planner.status === "invalid") fail("PLANNER_CONFLICT");
  const commitment = activeCommitment(room);
  if (!commitment || commitment.availability !== "confirmed") fail("COMMITMENT_REQUIRED");
  const plannerHash = plannerSnapshotHash(room.snapshot);
  if (!plannerHash || commitment.plannerSnapshotHash !== plannerHash)
    fail("PLANNER_COMMITMENT_STALE");
  if (planner.status === "needs_concierge" && !commitment.plannerAcknowledged)
    fail("PLANNER_NEEDS_CONCIERGE");
  if (isQuoteStale(commitment)) fail("STALE_QUOTE");
  return {
    planner,
    profileId: room.snapshot.profileId,
    commitment,
    plannerHash,
    commitmentHash: commitmentBinding(commitment),
  };
}

function assertAvailabilityHoldAllowsCommercialStep(
  room: RequestRoomView,
  to: RequestRoomState,
  now = Date.now(),
): void {
  if (!room.planner || !["quote", "payment", "confirmed"].includes(to)) return;
  const hold = room.availabilityHold;
  if (!hold) fail("AVAILABILITY_HOLD_REQUIRED");
  if (hold.state === "preparing" || hold.state === "confirming")
    fail("AVAILABILITY_HOLD_IN_PROGRESS");
  if (hold.state !== "confirmed" || new Date(hold.expiresAt).getTime() <= now)
    fail("AVAILABILITY_HOLD_STALE");
  const commitment = activeCommitment(room);
  if (!commitment || commitment.version !== hold.commitmentVersion) fail("AVAILABILITY_HOLD_STALE");
  if (commitment.plannerSnapshotHash !== plannerSnapshotHash(room.snapshot))
    fail("AVAILABILITY_HOLD_STALE");
}

function snapshotWithItinerary(
  snapshot: RequestSnapshot,
  itinerary: MultiCityPlannerInput | null | undefined,
): RequestSnapshot {
  if (!itinerary) return { ...snapshot, itinerary: null };
  if (!Array.isArray(itinerary.legs)) fail("INVALID_ITINERARY");
  const citySummary = itinerary.legs
    .map((leg) => {
      const slug = typeof leg?.citySlug === "string" ? leg.citySlug.trim().toLowerCase() : "";
      return getCity(slug)?.en ?? slug;
    })
    .filter(Boolean)
    .join(" → ");
  const firstStart = itinerary.legs[0]?.startAt;
  const date =
    typeof firstStart === "string" && /^\d{4}-\d{2}-\d{2}/.test(firstStart)
      ? firstStart.slice(0, 10)
      : snapshot.date;
  return {
    ...snapshot,
    city: citySummary.slice(0, 120) || snapshot.city,
    date,
    itinerary,
  };
}

function assertPlannerAllowsCommercialStep(room: RequestRoomView, to: RequestRoomState): void {
  if (!room.planner || !["quote", "payment", "confirmed"].includes(to)) return;
  const active = room.commitments.find((commitment) => commitment.status === "active");
  if (active && active.plannerSnapshotHash !== plannerSnapshotHash(room.snapshot))
    fail("PLANNER_COMMITMENT_STALE");
  if (room.planner.status === "conflict" || room.planner.status === "invalid")
    fail("PLANNER_CONFLICT");
  if (
    room.planner.status === "needs_concierge" &&
    !room.commitments.find((commitment) => commitment.status === "active")?.plannerAcknowledged
  ) {
    fail("PLANNER_NEEDS_CONCIERGE");
  }
}

function mapRoom(
  row: RoomRow,
  commitments: RequestRoomCommitment[] = [],
  availabilityHold: RequestRoomAvailabilityHold | null = null,
): RequestRoomView {
  return {
    id: row.id,
    leadId: row.lead_id,
    state: row.state,
    version: row.version,
    snapshot: jsonObject(row.snapshot),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    currentCommitmentVersion: row.current_commitment_version,
    commitments,
    planner: plannerForSnapshot(jsonObject(row.snapshot)),
    availabilityHold,
  };
}

function mapCommitment(row: CommitmentRow): RequestRoomCommitment {
  const conditions = normalizeConditions(jsonObject(row.conditions));
  return {
    ...conditions,
    version: row.version,
    status: row.status,
    diff: jsonObject(row.diff),
    createdAt: iso(row.created_at),
  };
}

function normalizeConditions(input: Partial<CommitmentConditions>): CommitmentConditions {
  const amount = input.amountMinor ?? null;
  if (amount !== null && (!Number.isSafeInteger(amount) || amount <= 0)) fail("INVALID_COMMITMENT");
  const currency = input.currency?.trim().toUpperCase() || null;
  if (currency && !/^[A-Z]{3}$/.test(currency)) fail("INVALID_COMMITMENT");
  if (amount !== null && !currency) fail("INVALID_COMMITMENT");
  const validUntil = input.validUntil ? new Date(input.validUntil) : null;
  if (validUntil && !Number.isFinite(validUntil.getTime())) fail("INVALID_COMMITMENT");
  const paymentVerifiedAt = input.paymentVerifiedAt ? new Date(input.paymentVerifiedAt) : null;
  if (paymentVerifiedAt && !Number.isFinite(paymentVerifiedAt.getTime()))
    fail("INVALID_COMMITMENT");
  if (paymentVerifiedAt && !input.paymentReference?.trim()) fail("INVALID_COMMITMENT");
  return {
    city: input.city?.trim().slice(0, 120) || null,
    date: input.date?.trim().slice(0, 20) || null,
    duration: input.duration?.trim().slice(0, 80) || null,
    availability: input.availability ?? "unconfirmed",
    amountMinor: amount,
    currency,
    paymentReference: input.paymentReference?.trim().slice(0, 160) || null,
    paymentVerifiedAt: paymentVerifiedAt?.toISOString() ?? null,
    validUntil: validUntil?.toISOString() ?? null,
    notes: input.notes?.trim().slice(0, 1000) || null,
    plannerAcknowledged: input.plannerAcknowledged === true,
    plannerSnapshotHash: input.plannerSnapshotHash?.trim() || null,
    serviceContract: Array.isArray(input.serviceContract)
      ? input.serviceContract.map((service) => ({
          slug: String(service.slug).trim().slice(0, 64),
          title: {
            ru: String(service.title?.ru ?? "")
              .trim()
              .slice(0, 140),
            en: String(service.title?.en ?? "")
              .trim()
              .slice(0, 140),
            ar: String(service.title?.ar ?? "")
              .trim()
              .slice(0, 140),
          },
          description: {
            ru: String(service.description?.ru ?? "")
              .trim()
              .slice(0, 500),
            en: String(service.description?.en ?? "")
              .trim()
              .slice(0, 500),
            ar: String(service.description?.ar ?? "")
              .trim()
              .slice(0, 500),
          },
          includedWithTime: service.includedWithTime === true,
        }))
      : [],
  };
}

export function diffCommitment(
  previous: CommitmentConditions | null,
  next: CommitmentConditions,
): CommitmentDiff {
  const diff = {} as CommitmentDiff;
  for (const key of Object.keys(next) as (keyof CommitmentConditions)[]) {
    const before = previous?.[key] ?? null;
    const after = next[key] ?? null;
    const same =
      Array.isArray(before) || Array.isArray(after)
        ? JSON.stringify(before) === JSON.stringify(after)
        : before === after;
    if (!same) diff[key] = { before, after };
  }
  return diff;
}

export function isQuoteStale(commitment: CommitmentConditions | null, now = Date.now()): boolean {
  if (!commitment?.validUntil) return false;
  return new Date(commitment.validUntil).getTime() <= now;
}

export function canTransition(from: RequestRoomState, to: RequestRoomState): boolean {
  return REQUEST_ROOM_TRANSITIONS[from].includes(to);
}

function leadStatusFor(state: RequestRoomState): {
  status: "new" | "in_progress" | "closed";
  outcome?: "done" | "lost";
} {
  if (state === "received") return { status: "new" };
  if (state === "completed") return { status: "closed", outcome: "done" };
  if (state === "cancelled") return { status: "closed", outcome: "lost" };
  return { status: "in_progress" };
}

function assertTransition(room: RequestRoomView, to: RequestRoomState, now = Date.now()): void {
  if (!canTransition(room.state, to)) fail("INVALID_TRANSITION");
  const active = room.commitments.find((c) => c.status === "active") ?? null;
  assertPlannerAllowsCommercialStep(room, to);
  if (to === "quote" && (!active || active.availability !== "confirmed"))
    fail("COMMITMENT_REQUIRED");
  if (to === "payment") {
    if (!active || active.amountMinor === null || !active.currency) fail("COMMITMENT_REQUIRED");
    if (isQuoteStale(active, now)) fail("STALE_QUOTE");
  }
  if (to === "confirmed") {
    if (!active || !active.paymentReference || !active.paymentVerifiedAt)
      fail("PAYMENT_CONFIRMATION_REQUIRED");
    if (isQuoteStale(active, now)) fail("STALE_QUOTE");
  }
  assertAvailabilityHoldAllowsCommercialStep(room, to, now);
}

async function roomWithTx(
  tx: Sql | TransactionSql,
  roomId: string,
  lock = false,
): Promise<RequestRoomView | null> {
  const rows = await tx<RoomRow[]>`
    SELECT id, lead_id, actor_tg_id, state, version, snapshot, current_commitment_version, created_at, updated_at
    FROM request_rooms WHERE id = ${roomId}::uuid ${lock ? tx`FOR UPDATE` : tx``}`;
  const row = rows[0];
  if (!row) return null;
  const commitments = await tx<CommitmentRow[]>`
    SELECT room_id, version, status, conditions, diff, created_by, created_at
    FROM request_room_commitments WHERE room_id = ${roomId}::uuid ORDER BY version DESC`;
  const availabilityHold = await availabilityHoldWithTx(tx, roomId, lock);
  return mapRoom(row, commitments.map(mapCommitment), availabilityHold?.view ?? null);
}

function holdIsActive(state: RequestRoomAvailabilityHoldState): boolean {
  return ["preparing", "held", "confirming", "confirmed"].includes(state);
}

async function releaseAvailabilityReservations(ids: string[]): Promise<void> {
  for (const id of ids) {
    await releaseAvailabilityReservation(id).catch((error) =>
      console.error("[request-room] availability reservation release failed:", error),
    );
  }
}

async function markAvailabilityHoldReleased(groupId: string): Promise<string[]> {
  const result = await sql().begin(async (tx) => {
    const [row] = await tx<AvailabilityHoldRow[]>`
      SELECT id, room_id, state, idempotency_key, fingerprint,
        confirmation_key, confirmation_fingerprint, commitment_version,
        commitment_hash, planner_snapshot_hash, room_version,
        reservation_keys, reservation_ids, leg_snapshots, expires_at,
        confirmed_at, released_at, created_by, created_at, updated_at
      FROM request_room_availability_holds
      WHERE id = ${groupId}::uuid
      FOR UPDATE`;
    if (!row) return [];
    const ids = jsonArray<string>(row.reservation_ids);
    if (holdIsActive(row.state)) {
      await tx`
        UPDATE request_room_availability_holds
        SET state = 'released', released_at = now(), updated_at = now()
        WHERE id = ${groupId}::uuid AND state IN ('preparing', 'held', 'confirming', 'confirmed')`;
    }
    return ids;
  });
  await releaseAvailabilityReservations(result);
  return result;
}

async function knownBusyDaysForItinerary(
  tx: Sql | TransactionSql,
  profileId: string,
  planner: MultiCityPlannerResult,
): Promise<void> {
  const days = itineraryDays(planner);
  if (!days.length) fail("INVALID_ITINERARY");
  const rows = await tx<{ day: string }[]>`
    SELECT to_char(day, 'YYYY-MM-DD') AS day
    FROM profile_busy_days
    WHERE profile_id = ${profileId}::uuid AND day = ANY(${days}::date[])
    ORDER BY day`;
  if (rows.length) fail("AVAILABILITY_CONFLICT");
}

async function holdRow(
  tx: Sql | TransactionSql,
  groupId: string,
  lock = false,
): Promise<AvailabilityHoldRow | null> {
  const rows = await tx<AvailabilityHoldRow[]>`
    SELECT id, room_id, state, idempotency_key, fingerprint,
      confirmation_key, confirmation_fingerprint, commitment_version,
      commitment_hash, planner_snapshot_hash, room_version,
      reservation_keys, reservation_ids, leg_snapshots, expires_at,
      confirmed_at, released_at, created_by, created_at, updated_at
    FROM request_room_availability_holds
    WHERE id = ${groupId}::uuid
    LIMIT 1
    ${lock ? tx`FOR UPDATE` : tx``}`;
  return rows[0] ?? null;
}

async function groupReservations(group: AvailabilityHoldRow): Promise<AvailabilityReservation[]> {
  const reservations: AvailabilityReservation[] = [];
  for (const id of jsonArray<string>(group.reservation_ids)) {
    const reservation = await getAvailabilityReservation(id);
    if (!reservation) fail("AVAILABILITY_HOLD_STALE");
    reservations.push(reservation);
  }
  return reservations;
}

function assertLiveHeldReservations(reservations: AvailabilityReservation[]): void {
  if (!reservations.length || reservations.some((reservation) => reservation.state !== "held"))
    fail("AVAILABILITY_HOLD_STALE");
}

async function persistReservationId(groupId: string, reservationIds: string[]): Promise<void> {
  const [updated] = await sql()<AvailabilityHoldRow[]>`
    UPDATE request_room_availability_holds
    SET reservation_ids = ${sqlJson(reservationIds)}, updated_at = now()
    WHERE id = ${groupId}::uuid AND state = 'preparing'
    RETURNING id, room_id, state, idempotency_key, fingerprint,
      confirmation_key, confirmation_fingerprint, commitment_version,
      commitment_hash, planner_snapshot_hash, room_version,
      reservation_keys, reservation_ids, leg_snapshots, expires_at,
      confirmed_at, released_at, created_by, created_at, updated_at`;
  if (!updated) fail("AVAILABILITY_HOLD_STALE");
}

async function createReservationsForGroup(
  group: AvailabilityHoldRow,
  profileId: string,
): Promise<AvailabilityReservation[]> {
  const legs = jsonArray<{ citySlug: string; startAt: string; endAt: string }>(group.leg_snapshots);
  const reservationKeys = jsonArray<string>(group.reservation_keys);
  const reservationIds = jsonArray<string>(group.reservation_ids);
  const reservations: AvailabilityReservation[] = [];
  const ttlSeconds = Math.max(
    1,
    Math.ceil((new Date(group.expires_at).getTime() - Date.now()) / 1000),
  );
  if (new Date(group.expires_at).getTime() <= Date.now()) fail("AVAILABILITY_HOLD_STALE");
  for (let index = 0; index < legs.length; index += 1) {
    const existingId = reservationIds[index];
    if (existingId) {
      const known = await getAvailabilityReservation(existingId);
      if (!known) fail("AVAILABILITY_HOLD_STALE");
      if (known.state !== "held") fail("AVAILABILITY_HOLD_STALE");
      reservations.push(known);
      continue;
    }
    const leg = legs[index];
    const result = await createAvailabilityHold({
      resourceKey: availabilityResourceKey(profileId, leg.citySlug),
      startAt: leg.startAt,
      endAt: leg.endAt,
      idempotencyKey: reservationKeys[index],
      holdTtlSeconds: ttlSeconds,
    });
    if (!result.ok || result.reservation.state !== "held") fail("AVAILABILITY_CONFLICT");
    reservationIds[index] = result.reservation.id;
    await persistReservationId(group.id, reservationIds);
    reservations.push(result.reservation);
  }
  assertLiveHeldReservations(reservations);
  return reservations;
}

export async function getRequestRoom(
  roomId: string,
  actor: Actor,
): Promise<RequestRoomView | null> {
  await ensureRequestRoomSchema();
  const room = await roomWithTx(sql(), roomId);
  if (!room) return null;
  const [owner] = await sql()<{ actor_tg_id: number | string }[]>`
    SELECT actor_tg_id FROM request_rooms WHERE id = ${roomId}::uuid LIMIT 1`;
  if (actor.role === "client" && Number(owner?.actor_tg_id) !== actor.id) fail("FORBIDDEN");
  return room;
}

export async function createRequestRoom(
  actorId: number,
  snapshot: RequestSnapshot,
  idempotencyKey: string,
): Promise<{ room: RequestRoomView; replayed: boolean }> {
  await ensureRequestRoomSchema();
  const key = asIdempotencyKey(idempotencyKey);
  const sentSnapshot = snapshotWithItinerary(snapshot, snapshot.itinerary);
  const profileId =
    sentSnapshot.profileId && /^[0-9a-f-]{36}$/i.test(sentSnapshot.profileId)
      ? sentSnapshot.profileId
      : null;
  const [profile] = profileId
    ? await sql()<{ id: string; name: string | null }[]>`
        SELECT id, name FROM profiles
        WHERE id = ${profileId}::uuid AND status = 'published'
          AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
          AND updated_at <= now()
        LIMIT 1`
    : [];
  if (profileId && !profile) fail("NOT_FOUND");
  const linkedProfileId = profile?.id ?? null;
  // The page sends the profile name; when it points at a real profile the
  // stored name wins, so managers never see a name the guest typed in.
  const persistedSnapshot: RequestSnapshot = profile?.name
    ? { ...sentSnapshot, profileName: profile.name }
    : sentSnapshot;
  const started = Date.now();
  const result = await sql().begin(async (tx) => {
    const [existing] = await tx<RoomRow[]>`
      SELECT id, lead_id, actor_tg_id, state, version, snapshot, current_commitment_version, created_at, updated_at
      FROM request_rooms WHERE actor_tg_id = ${actorId} AND idempotency_key = ${key} LIMIT 1`;
    if (existing) {
      if (hashPayload(existing.snapshot) !== hashPayload(persistedSnapshot))
        fail("IDEMPOTENCY_CONFLICT");
      const room = await roomWithTx(tx, existing.id);
      return { room: room!, replayed: true };
    }
    const [lead] = await tx<{ id: string }[]>`
      INSERT INTO leads ${tx({
        profile_id: linkedProfileId,
        profile_name: persistedSnapshot.profileName,
        name: "Гость",
        city: persistedSnapshot.city,
        date: persistedSnapshot.date,
        duration: persistedSnapshot.duration,
        language: persistedSnapshot.language,
        method: "telegram",
        ...sealedContact("telegram", `Telegram ID ${actorId}`),
        notes: persistedSnapshot.notes,
        locale: persistedSnapshot.locale,
        tg_user_id: actorId,
        status: "new",
      })}
      RETURNING id`;
    const [row] = await tx<RoomRow[]>`
      INSERT INTO request_rooms ${tx({
        lead_id: lead.id,
        actor_tg_id: actorId,
        state: "received",
        version: 1,
        idempotency_key: key,
        snapshot: sqlJson(persistedSnapshot),
      })}
      RETURNING id, lead_id, actor_tg_id, state, version, snapshot, current_commitment_version, created_at, updated_at`;
    await tx`
      INSERT INTO request_room_events ${tx({
        room_id: row.id,
        idempotency_key: `create:${key}`,
        fingerprint: hashPayload(persistedSnapshot),
        from_state: "received",
        to_state: "received",
        actor_tg_id: actorId,
        actor_role: "client",
        metadata: sqlJson({ event: "created" }),
      })}`;
    await tx`
      INSERT INTO request_room_analytics ${tx({
        room_id: row.id,
        event: "room_created",
        state: "received",
        city: persistedSnapshot.city.slice(0, 120),
        latency_ms: Date.now() - started,
      })}`;
    return { room: mapRoom(row), replayed: false };
  });
  if (!result.replayed) {
    await changeLeadStatus(result.room.leadId, "new", "request-room").catch((error) =>
      console.error("[request-room] lead status log failed:", error),
    );
    const base = webAppUrl();
    const roomUrl = base ? `${base}/request-room/${result.room.id}?mode=manager` : null;
    const markup = roomUrl
      ? { inline_keyboard: [[{ text: "Открыть Private Request Room", url: roomUrl }]] }
      : undefined;
    await notifyAdminsQueued(
      [
        "🔐 <b>Новая Private Request Room</b>",
        `Профиль: <b>${escapeHtml(persistedSnapshot.profileName)}</b>`,
        `Город: ${escapeHtml(persistedSnapshot.city)}`,
        persistedSnapshot.date ? `Дата: ${escapeHtml(persistedSnapshot.date)}` : null,
        "Цена и наличие не определялись автоматически — подтвердите условия в комнате.",
      ]
        .filter(Boolean)
        .join("\n"),
      markup,
    );
  }
  return result;
}

export async function createRequestRoomAvailabilityHold(
  roomId: string,
  actor: Actor,
  ttlMinutes: number,
  expectedVersion: number,
  idempotencyKey: string,
): Promise<{ room: RequestRoomView; replayed: boolean }> {
  if (actor.role !== "manager") fail("FORBIDDEN");
  if (!Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 24 * 60)
    fail("INVALID_COMMITMENT");
  await ensureRequestRoomSchema();
  const key = asIdempotencyKey(idempotencyKey);
  const fingerprint = hashPayload({ ttlMinutes, expectedVersion, actor: actor.role });

  type Preparation =
    | { done: true; room: RequestRoomView; replayed: boolean }
    | { done: false; group: AvailabilityHoldRow; profileId: string };

  let expiredReleaseIds: string[] = [];
  const preparation = await sql().begin(async (tx): Promise<Preparation> => {
    const locked = await roomWithTx(tx, roomId, true);
    if (!locked) fail("NOT_FOUND");
    const [existing] = await tx<AvailabilityHoldRow[]>`
      SELECT id, room_id, state, idempotency_key, fingerprint,
        confirmation_key, confirmation_fingerprint, commitment_version,
        commitment_hash, planner_snapshot_hash, room_version,
        reservation_keys, reservation_ids, leg_snapshots, expires_at,
        confirmed_at, released_at, created_by, created_at, updated_at
      FROM request_room_availability_holds
      WHERE room_id = ${roomId}::uuid AND idempotency_key = ${key}
      LIMIT 1
      FOR UPDATE`;
    if (existing) {
      if (existing.fingerprint !== fingerprint) fail("IDEMPOTENCY_CONFLICT");
      if (["held", "confirming", "confirmed", "released", "expired"].includes(existing.state))
        return { done: true, room: locked, replayed: true };
      if (locked.version !== existing.room_version) fail("CONCURRENT_UPDATE");
      const binding = assertAvailabilityBinding(locked);
      if (
        binding.commitment.version !== existing.commitment_version ||
        binding.commitmentHash !== existing.commitment_hash ||
        binding.plannerHash !== existing.planner_snapshot_hash
      )
        fail("AVAILABILITY_HOLD_STALE");
      return {
        done: false,
        group: existing,
        profileId: binding.profileId,
      };
    }

    if (locked.availabilityHold && holdIsActive(locked.availabilityHold.state)) {
      if (locked.availabilityHold.state === "preparing") {
        const recovery = await availabilityHoldWithTx(tx, roomId, true);
        if (!recovery || recovery.row.state !== "preparing") fail("AVAILABILITY_HOLD_IN_PROGRESS");
        // Another manager's preparation that is still running is not ours to
        // take over; only one stuck past PREPARING_STALE_MS (a crashed
        // process) is recovered under a different idempotency key.
        if (Date.now() - new Date(recovery.row.updated_at).getTime() < PREPARING_STALE_MS)
          fail("AVAILABILITY_HOLD_IN_PROGRESS");
        if (locked.version !== recovery.row.room_version) fail("CONCURRENT_UPDATE");
        const binding = assertAvailabilityBinding(locked);
        if (
          binding.commitment.version !== recovery.row.commitment_version ||
          binding.commitmentHash !== recovery.row.commitment_hash ||
          binding.plannerHash !== recovery.row.planner_snapshot_hash
        )
          fail("AVAILABILITY_HOLD_STALE");
        return { done: false, group: recovery.row, profileId: binding.profileId };
      }
      fail("AVAILABILITY_HOLD_IN_PROGRESS");
    }
    if (locked.availabilityHold?.state === "expired") {
      const expired = await availabilityHoldWithTx(tx, roomId, true);
      expiredReleaseIds = expired ? jsonArray<string>(expired.row.reservation_ids) : [];
      await tx`
        UPDATE request_room_availability_holds
        SET state = 'expired', updated_at = now()
        WHERE id = ${locked.availabilityHold.id}::uuid
          AND state IN ('held', 'confirming', 'confirmed')`;
    }
    if (locked.version !== expectedVersion) fail("CONCURRENT_UPDATE");
    if (locked.state !== "availability") fail("INVALID_TRANSITION");
    const binding = assertAvailabilityBinding(locked);
    await knownBusyDaysForItinerary(tx, binding.profileId, binding.planner);

    const legs = holdLegSnapshots(binding.planner);
    const reservationKeys = reservationKeysFor(roomId, key, legs.length);
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
    const [group] = await tx<AvailabilityHoldRow[]>`
      INSERT INTO request_room_availability_holds ${tx({
        room_id: roomId,
        state: "preparing",
        idempotency_key: key,
        fingerprint,
        commitment_version: binding.commitment.version,
        commitment_hash: binding.commitmentHash,
        planner_snapshot_hash: binding.plannerHash,
        room_version: expectedVersion + 1,
        reservation_keys: sqlJson(reservationKeys),
        reservation_ids: sqlJson([]),
        leg_snapshots: sqlJson(legs),
        expires_at: expiresAt,
        created_by: actor.id,
      })}
      RETURNING id, room_id, state, idempotency_key, fingerprint,
        confirmation_key, confirmation_fingerprint, commitment_version,
        commitment_hash, planner_snapshot_hash, room_version,
        reservation_keys, reservation_ids, leg_snapshots, expires_at,
        confirmed_at, released_at, created_by, created_at, updated_at`;
    if (!group) fail("AVAILABILITY_HOLD_CONFLICT");
    const [updated] = await tx<RoomRow[]>`
      UPDATE request_rooms
      SET version = version + 1, updated_at = now()
      WHERE id = ${roomId}::uuid AND version = ${expectedVersion}
      RETURNING id, lead_id, actor_tg_id, state, version, snapshot, current_commitment_version, created_at, updated_at`;
    if (!updated) fail("CONCURRENT_UPDATE");
    return { done: false, group, profileId: binding.profileId };
  });

  if (preparation.done) return { room: preparation.room, replayed: preparation.replayed };
  await releaseAvailabilityReservations(expiredReleaseIds);

  let reservations: AvailabilityReservation[];
  try {
    reservations = await createReservationsForGroup(preparation.group, preparation.profileId);
  } catch (error) {
    if (
      error instanceof RequestRoomError &&
      ["AVAILABILITY_CONFLICT", "AVAILABILITY_HOLD_STALE"].includes(error.code)
    ) {
      await markAvailabilityHoldReleased(preparation.group.id);
    }
    throw error;
  }

  const finalized = await sql().begin(async (tx) => {
    const group = await holdRow(tx, preparation.group.id, true);
    const locked = await roomWithTx(tx, roomId, true);
    if (!group || !locked) fail("NOT_FOUND");
    if (group.state === "held" && locked.version === group.room_version) {
      const room = await roomWithTx(tx, roomId);
      if (!room) fail("NOT_FOUND");
      return { stale: false as const, replayed: true as const, room };
    }
    if (group.state !== "preparing" || locked.version !== group.room_version) {
      const ids = jsonArray<string>(group.reservation_ids);
      await tx`
        UPDATE request_room_availability_holds
        SET state = 'released', released_at = now(), updated_at = now()
        WHERE id = ${group.id}::uuid AND state = 'preparing'`;
      return { stale: true as const, replayed: false as const, ids, room: locked };
    }
    const expiresAt = reservations.reduce(
      (earliest, reservation) =>
        new Date(reservation.expiresAt).getTime() < earliest.getTime()
          ? new Date(reservation.expiresAt)
          : earliest,
      new Date(group.expires_at),
    );
    await tx`
      UPDATE request_room_availability_holds
      SET state = 'held', expires_at = ${expiresAt}, updated_at = now()
      WHERE id = ${group.id}::uuid AND state = 'preparing'`;
    await tx`
      INSERT INTO request_room_events ${tx({
        room_id: roomId,
        idempotency_key: `availability-hold:${key}`,
        fingerprint,
        from_state: locked.state,
        to_state: locked.state,
        actor_tg_id: actor.id,
        actor_role: actor.role,
        metadata: sqlJson({
          event: "availability_hold_created",
          legCount: reservations.length,
        }),
      })}
      ON CONFLICT (room_id, idempotency_key) DO NOTHING`;
    const room = await roomWithTx(tx, roomId);
    if (!room) fail("NOT_FOUND");
    return { stale: false as const, replayed: false as const, room };
  });
  if (finalized.stale) {
    await releaseAvailabilityReservations(finalized.ids);
    fail("CONCURRENT_UPDATE");
  }
  return { room: finalized.room, replayed: finalized.replayed };
}

export async function confirmRequestRoomAvailabilityHold(
  roomId: string,
  actor: Actor,
  confirmationTtlMinutes: number,
  expectedVersion: number,
  idempotencyKey: string,
): Promise<{ room: RequestRoomView; replayed: boolean }> {
  if (actor.role !== "manager") fail("FORBIDDEN");
  if (
    !Number.isInteger(confirmationTtlMinutes) ||
    confirmationTtlMinutes < 1 ||
    confirmationTtlMinutes > 24 * 60
  )
    fail("INVALID_COMMITMENT");
  await ensureRequestRoomSchema();
  const key = asIdempotencyKey(idempotencyKey);
  const fingerprint = hashPayload({ confirmationTtlMinutes, expectedVersion, actor: actor.role });

  type ConfirmationPreparation =
    | { done: true; room: RequestRoomView; replayed: boolean }
    | {
        done: false;
        group: AvailabilityHoldRow;
        confirmationTtlSeconds: number;
        confirmationKey: string;
      };

  const preparation = await sql().begin(async (tx): Promise<ConfirmationPreparation> => {
    const locked = await roomWithTx(tx, roomId, true);
    if (!locked) fail("NOT_FOUND");
    const latest = await availabilityHoldWithTx(tx, roomId, true);
    if (!latest) fail("AVAILABILITY_HOLD_REQUIRED");
    const group = latest.row;
    if (group.state === "confirmed") {
      if (group.confirmation_key === key && group.confirmation_fingerprint !== fingerprint)
        fail("IDEMPOTENCY_CONFLICT");
      return { done: true, room: locked, replayed: true };
    }
    if (group.state === "preparing") fail("AVAILABILITY_HOLD_IN_PROGRESS");
    if (group.state === "confirming") {
      if (group.confirmation_key === key && group.confirmation_fingerprint !== fingerprint)
        fail("IDEMPOTENCY_CONFLICT");
      if (locked.version !== group.room_version) fail("CONCURRENT_UPDATE");
      const binding = assertAvailabilityBinding(locked);
      if (
        binding.commitment.version !== group.commitment_version ||
        binding.commitmentHash !== group.commitment_hash ||
        binding.plannerHash !== group.planner_snapshot_hash
      )
        fail("AVAILABILITY_HOLD_STALE");
      const remaining = binding.commitment.validUntil
        ? Math.ceil((new Date(binding.commitment.validUntil).getTime() - Date.now()) / 1000)
        : confirmationTtlMinutes * 60;
      return {
        done: false,
        group,
        confirmationTtlSeconds: Math.max(1, Math.min(confirmationTtlMinutes * 60, remaining)),
        confirmationKey: group.confirmation_key ?? key,
      };
    }
    if (group.state !== "held") fail("AVAILABILITY_HOLD_STALE");
    if (locked.version !== expectedVersion) fail("CONCURRENT_UPDATE");
    const binding = assertAvailabilityBinding(locked);
    if (
      binding.commitment.version !== group.commitment_version ||
      binding.commitmentHash !== group.commitment_hash ||
      binding.plannerHash !== group.planner_snapshot_hash
    )
      fail("AVAILABILITY_HOLD_STALE");
    const remaining = binding.commitment.validUntil
      ? Math.ceil((new Date(binding.commitment.validUntil).getTime() - Date.now()) / 1000)
      : confirmationTtlMinutes * 60;
    const confirmationTtlSeconds = Math.max(
      1,
      Math.min(confirmationTtlMinutes * 60, remaining, 24 * 60 * 60),
    );
    const [updated] = await tx<AvailabilityHoldRow[]>`
      UPDATE request_room_availability_holds
      SET state = 'confirming', confirmation_key = ${key},
        confirmation_fingerprint = ${fingerprint}, room_version = ${expectedVersion + 1},
        updated_at = now()
      WHERE id = ${group.id}::uuid AND state = 'held'
      RETURNING id, room_id, state, idempotency_key, fingerprint,
        confirmation_key, confirmation_fingerprint, commitment_version,
        commitment_hash, planner_snapshot_hash, room_version,
        reservation_keys, reservation_ids, leg_snapshots, expires_at,
        confirmed_at, released_at, created_by, created_at, updated_at`;
    if (!updated) fail("CONCURRENT_UPDATE");
    const [roomRow] = await tx<RoomRow[]>`
      UPDATE request_rooms
      SET version = version + 1, updated_at = now()
      WHERE id = ${roomId}::uuid AND version = ${expectedVersion}
      RETURNING id, lead_id, actor_tg_id, state, version, snapshot, current_commitment_version, created_at, updated_at`;
    if (!roomRow) fail("CONCURRENT_UPDATE");
    return { done: false, group: updated, confirmationTtlSeconds, confirmationKey: key };
  });

  if (preparation.done) return { room: preparation.room, replayed: preparation.replayed };

  let reservations: AvailabilityReservation[];
  try {
    reservations = await groupReservations(preparation.group);
    if (
      reservations.some(
        (reservation) =>
          !["held", "confirmed"].includes(reservation.state) ||
          new Date(reservation.expiresAt).getTime() <= Date.now(),
      )
    )
      fail("AVAILABILITY_HOLD_STALE");
    const keys = confirmationKeysFor(
      preparation.group.id,
      preparation.confirmationKey,
      reservations.length,
    );
    const confirmed: AvailabilityReservation[] = [];
    for (let index = 0; index < reservations.length; index += 1) {
      const reservation = reservations[index];
      if (reservation.state === "confirmed") {
        confirmed.push(reservation);
        continue;
      }
      const result = await confirmAvailability({
        reservationId: reservation.id,
        idempotencyKey: keys[index],
        confirmationTtlSeconds: preparation.confirmationTtlSeconds,
      });
      if (result.ok) {
        confirmed.push(result.reservation);
        continue;
      }
      if (result.reservation?.state === "confirmed") {
        confirmed.push(result.reservation);
        continue;
      }
      fail("AVAILABILITY_HOLD_STALE");
    }
    reservations = confirmed;
  } catch (error) {
    if (
      error instanceof RequestRoomError &&
      ["AVAILABILITY_HOLD_STALE", "AVAILABILITY_CONFLICT"].includes(error.code)
    ) {
      await markAvailabilityHoldReleased(preparation.group.id);
    }
    throw error;
  }

  const finalized = await sql().begin(async (tx) => {
    const group = await holdRow(tx, preparation.group.id, true);
    const locked = await roomWithTx(tx, roomId, true);
    if (!group || !locked) fail("NOT_FOUND");
    if (group.state === "confirmed" && locked.version === group.room_version) {
      const room = await roomWithTx(tx, roomId);
      if (!room) fail("NOT_FOUND");
      return { stale: false as const, replayed: true as const, room };
    }
    if (
      group.state !== "confirming" ||
      group.confirmation_key !== preparation.confirmationKey ||
      locked.version !== group.room_version
    ) {
      const ids = jsonArray<string>(group.reservation_ids);
      await tx`
        UPDATE request_room_availability_holds
        SET state = 'released', released_at = now(), updated_at = now()
        WHERE id = ${group.id}::uuid AND state = 'confirming'`;
      return { stale: true as const, ids, room: locked };
    }
    const expiresAt = reservations.reduce(
      (earliest, reservation) =>
        new Date(reservation.expiresAt).getTime() < earliest.getTime()
          ? new Date(reservation.expiresAt)
          : earliest,
      new Date(group.expires_at),
    );
    await tx`
      UPDATE request_room_availability_holds
      SET state = 'confirmed', expires_at = ${expiresAt}, confirmed_at = now(), updated_at = now()
      WHERE id = ${group.id}::uuid AND state = 'confirming'`;
    await tx`
      INSERT INTO request_room_events ${tx({
        room_id: roomId,
        idempotency_key: `availability-confirm:${preparation.confirmationKey}`,
        fingerprint: group.confirmation_fingerprint ?? fingerprint,
        from_state: locked.state,
        to_state: locked.state,
        actor_tg_id: actor.id,
        actor_role: actor.role,
        metadata: sqlJson({
          event: "availability_hold_confirmed",
          legCount: reservations.length,
        }),
      })}
      ON CONFLICT (room_id, idempotency_key) DO NOTHING`;
    const room = await roomWithTx(tx, roomId);
    if (!room) fail("NOT_FOUND");
    return { stale: false as const, replayed: false as const, room };
  });
  if (finalized.stale) {
    await releaseAvailabilityReservations(finalized.ids);
    fail("CONCURRENT_UPDATE");
  }
  return { room: finalized.room, replayed: finalized.replayed };
}

export async function releaseRequestRoomAvailabilityHold(
  roomId: string,
  actor: Actor,
  expectedVersion: number,
  idempotencyKey: string,
): Promise<{ room: RequestRoomView; replayed: boolean }> {
  if (actor.role !== "manager") fail("FORBIDDEN");
  await ensureRequestRoomSchema();
  const key = asIdempotencyKey(idempotencyKey);
  const fingerprint = hashPayload({ expectedVersion, actor: actor.role });
  const result = await sql().begin(async (tx) => {
    const locked = await roomWithTx(tx, roomId, true);
    if (!locked) fail("NOT_FOUND");
    const [event] = await tx<{ fingerprint: string }[]>`
      SELECT fingerprint FROM request_room_events
      WHERE room_id = ${roomId}::uuid AND idempotency_key = ${key}
      LIMIT 1`;
    if (event) {
      if (event.fingerprint !== fingerprint) fail("IDEMPOTENCY_CONFLICT");
      return { room: locked, ids: [], replayed: true };
    }
    const latest = await availabilityHoldWithTx(tx, roomId, true);
    if (!latest) fail("AVAILABILITY_HOLD_NOT_FOUND");
    const ids = jsonArray<string>(latest.row.reservation_ids);
    if (locked.version !== expectedVersion) fail("CONCURRENT_UPDATE");
    if (!holdIsActive(latest.row.state)) {
      return { room: locked, ids: [], replayed: true };
    }
    await tx`
      UPDATE request_room_availability_holds
      SET state = 'released', released_at = now(), updated_at = now()
      WHERE id = ${latest.row.id}::uuid AND state IN ('preparing', 'held', 'confirming', 'confirmed')`;
    await tx`
      UPDATE request_rooms SET version = version + 1, updated_at = now()
      WHERE id = ${roomId}::uuid AND version = ${expectedVersion}`;
    await tx`
      INSERT INTO request_room_events ${tx({
        room_id: roomId,
        idempotency_key: key,
        fingerprint,
        from_state: locked.state,
        to_state: locked.state,
        actor_tg_id: actor.id,
        actor_role: actor.role,
        metadata: sqlJson({ event: "availability_hold_released" }),
      })}`;
    const room = await roomWithTx(tx, roomId);
    if (!room) fail("NOT_FOUND");
    return { room, ids, replayed: false };
  });
  await releaseAvailabilityReservations(result.ids);
  return { room: result.room, replayed: result.replayed };
}

export async function transitionRequestRoom(
  roomId: string,
  actor: Actor,
  to: RequestRoomState,
  expectedVersion: number,
  idempotencyKey: string,
): Promise<{ room: RequestRoomView; replayed: boolean }> {
  await ensureRequestRoomSchema();
  const key = asIdempotencyKey(idempotencyKey);
  const payloadFingerprint = hashPayload({ to, expectedVersion, actor: actor.role });
  let releaseIds: string[] = [];
  const result = await sql().begin(async (tx) => {
    // Lock the room before looking up the key: a double-tap waiting on this
    // lock must see the first request's committed event and replay it.
    const locked = await roomWithTx(tx, roomId, true);
    if (!locked) fail("NOT_FOUND");
    const [event] = await tx<{ fingerprint: string }[]>`
      SELECT fingerprint FROM request_room_events
      WHERE room_id = ${roomId}::uuid AND idempotency_key = ${key} LIMIT 1`;
    // Ownership before the replay: a replay returns the whole room.
    const [owner] = await tx<{ actor_tg_id: number | string }[]>`
      SELECT actor_tg_id FROM request_rooms WHERE id = ${roomId}::uuid FOR UPDATE`;
    if (actor.role === "client" && Number(owner?.actor_tg_id) !== actor.id) fail("FORBIDDEN");
    if (event) {
      if (event.fingerprint !== payloadFingerprint) fail("IDEMPOTENCY_CONFLICT");
      return { room: locked, replayed: true, releaseIds: [] };
    }
    if (actor.role === "client" && to !== "cancelled") fail("FORBIDDEN");
    if (actor.role === "client" && (await moneyInFlight(tx, roomId))) {
      // Paid, being paid or being refunded: cancelling now would strand the
      // money (no refund path on a cancelled room). The manager settles it.
      fail("PAYMENT_IN_PROGRESS");
    }
    if (locked.version !== expectedVersion) fail("CONCURRENT_UPDATE");
    assertTransition(locked, to);
    if (to === "cancelled" || to === "completed" || to === "matching") {
      const hold = await availabilityHoldWithTx(tx, roomId, true);
      if (hold && holdIsActive(hold.row.state)) {
        releaseIds = jsonArray<string>(hold.row.reservation_ids);
        await tx`
          UPDATE request_room_availability_holds
          SET state = 'released', released_at = now(), updated_at = now()
          WHERE id = ${hold.row.id}::uuid
            AND state IN ('preparing', 'held', 'confirming', 'confirmed')`;
      }
    }
    const [updated] = await tx<RoomRow[]>`
      UPDATE request_rooms SET state = ${to}, version = version + 1, updated_at = now()
      WHERE id = ${roomId}::uuid AND version = ${expectedVersion}
      RETURNING id, lead_id, actor_tg_id, state, version, snapshot, current_commitment_version, created_at, updated_at`;
    if (!updated) fail("CONCURRENT_UPDATE");
    await tx`
      INSERT INTO request_room_events ${tx({
        room_id: roomId,
        idempotency_key: key,
        fingerprint: payloadFingerprint,
        from_state: locked.state,
        to_state: to,
        actor_tg_id: actor.id,
        actor_role: actor.role,
        metadata: sqlJson({}),
      })}`;
    await tx`
      INSERT INTO request_room_analytics ${tx({
        room_id: roomId,
        event: "state_changed",
        state: to,
        city: locked.snapshot.city.slice(0, 120),
        latency_ms: Date.now() - new Date(locked.updatedAt).getTime(),
      })}`;
    const room = await roomWithTx(tx, roomId);
    if (!room) fail("NOT_FOUND");
    return { room, replayed: false, releaseIds };
  });
  await releaseAvailabilityReservations(result.releaseIds);
  if (!result.replayed) {
    const lead = leadStatusFor(to);
    await changeLeadStatus(result.room.leadId, lead.status, actor.role, lead.outcome).catch(
      (error) => console.error("[request-room] lead transition fallback failed:", error),
    );
  }
  if (!result.room) fail("NOT_FOUND");
  return { room: result.room, replayed: result.replayed };
}

export async function addRequestRoomCommitment(
  roomId: string,
  managerId: number,
  conditionsInput: Partial<CommitmentConditions>,
  expectedVersion: number,
  idempotencyKey: string,
): Promise<{ room: RequestRoomView; commitment: RequestRoomCommitment; replayed: boolean }> {
  await ensureRequestRoomSchema();
  const key = asIdempotencyKey(idempotencyKey);
  const baseConditions = normalizeConditions(conditionsInput);
  const current = await getRequestRoom(roomId, { id: managerId, role: "manager" });
  if (!current) fail("NOT_FOUND");
  if (current.planner?.status === "conflict" && baseConditions.availability === "confirmed")
    fail("PLANNER_CONFLICT");
  if (
    current.planner?.status === "needs_concierge" &&
    baseConditions.availability === "confirmed" &&
    !baseConditions.plannerAcknowledged
  )
    fail("PLANNER_NEEDS_CONCIERGE");
  if (baseConditions.availability === "confirmed" && baseConditions.date) {
    if (current.snapshot.profileId) {
      const busy = await getBusyDays(current.snapshot.profileId, false);
      if (busy.includes(baseConditions.date)) fail("AVAILABILITY_CONFLICT");
    }
  }
  let releaseIds: string[] = [];
  const result = await sql().begin(async (tx) => {
    const locked = await roomWithTx(tx, roomId, true);
    if (!locked) fail("NOT_FOUND");
    const [existing] = await tx<CommitmentRow[]>`
      SELECT room_id, version, status, conditions, diff, created_by, created_at
      FROM request_room_commitments WHERE room_id = ${roomId}::uuid AND idempotency_key = ${key} LIMIT 1`;
    const plannerHash = plannerSnapshotHash(locked.snapshot);
    if (existing) {
      const existingConditions = normalizeConditions(jsonObject(existing.conditions));
      if (
        hashPayload({ ...existingConditions, serviceContract: [] }) !==
        hashPayload({ ...baseConditions, plannerSnapshotHash: plannerHash, serviceContract: [] })
      )
        fail("IDEMPOTENCY_CONFLICT");
      const commitment = mapCommitment(existing);
      const room = await roomWithTx(tx, roomId);
      return { room: room!, commitment, replayed: true };
    }
    if (locked.version !== expectedVersion) fail("CONCURRENT_UPDATE");
    if (locked.state === "completed" || locked.state === "cancelled") fail("INVALID_TRANSITION");
    await ensureProfileServicesSchema();
    const serviceContract = locked.snapshot.profileId
      ? (
          (await listEffectiveProfileServicesWithDatabase(tx, [locked.snapshot.profileId])).get(
            locked.snapshot.profileId,
          ) ?? []
        )
          .filter((service) => service.enabled && service.includedWithTime)
          .map(toServiceContractItem)
      : [];
    const conditions = {
      ...baseConditions,
      plannerSnapshotHash: plannerHash,
      serviceContract,
    };
    const hold = await availabilityHoldWithTx(tx, roomId, true);
    if (hold && holdIsActive(hold.row.state)) {
      releaseIds = jsonArray<string>(hold.row.reservation_ids);
      await tx`
        UPDATE request_room_availability_holds
        SET state = 'released', released_at = now(), updated_at = now()
        WHERE id = ${hold.row.id}::uuid
          AND state IN ('preparing', 'held', 'confirming', 'confirmed')`;
    }
    const previous = locked.commitments.find((c) => c.status === "active") ?? null;
    const version = (locked.currentCommitmentVersion ?? 0) + 1;
    await tx`
      UPDATE request_room_commitments SET status = 'superseded'
      WHERE room_id = ${roomId}::uuid AND status = 'active'`;
    const [row] = await tx<CommitmentRow[]>`
      INSERT INTO request_room_commitments ${tx({
        room_id: roomId,
        version,
        status: "active",
        idempotency_key: key,
        conditions: sqlJson(conditions),
        diff: sqlJson(diffCommitment(previous, conditions)),
        created_by: managerId,
      })}
      RETURNING room_id, version, status, conditions, diff, created_by, created_at`;
    await tx`
      UPDATE request_rooms SET current_commitment_version = ${version}, version = version + 1, updated_at = now()
      WHERE id = ${roomId}::uuid AND version = ${expectedVersion}`;
    await tx`
      INSERT INTO request_room_events ${tx({
        room_id: roomId,
        idempotency_key: `commitment:${key}`,
        fingerprint: hashPayload({ conditions, expectedVersion }),
        from_state: locked.state,
        to_state: locked.state,
        actor_tg_id: managerId,
        actor_role: "manager",
        metadata: sqlJson({ event: "commitment_created", version }),
      })}`;
    const room = await roomWithTx(tx, roomId);
    return { room: room!, commitment: mapCommitment(row), replayed: false };
  });
  await releaseAvailabilityReservations(releaseIds);
  return result;
}

export async function updateRequestRoomItinerary(
  roomId: string,
  actor: Actor,
  itinerary: MultiCityPlannerInput | null,
  expectedVersion: number,
  idempotencyKey: string,
): Promise<{ room: RequestRoomView; replayed: boolean }> {
  await ensureRequestRoomSchema();
  const key = asIdempotencyKey(idempotencyKey);
  if (itinerary && (!Array.isArray(itinerary.legs) || itinerary.legs.length > 8))
    fail("INVALID_ITINERARY");
  const payloadFingerprint = hashPayload({ itinerary, expectedVersion, actor: actor.role });
  let releaseIds: string[] = [];
  const result = await sql().begin(async (tx) => {
    // Lock the room before looking up the key: a double-tap waiting on this
    // lock must see the first request's committed event and replay it.
    const locked = await roomWithTx(tx, roomId, true);
    if (!locked) fail("NOT_FOUND");
    const [event] = await tx<{ fingerprint: string }[]>`
      SELECT fingerprint FROM request_room_events
      WHERE room_id = ${roomId}::uuid AND idempotency_key = ${key} LIMIT 1`;
    // Ownership before the replay: a replay returns the whole room.
    const [owner] = await tx<{ actor_tg_id: number | string }[]>`
      SELECT actor_tg_id FROM request_rooms WHERE id = ${roomId}::uuid FOR UPDATE`;
    if (actor.role === "client" && Number(owner?.actor_tg_id) !== actor.id) fail("FORBIDDEN");
    if (event) {
      if (event.fingerprint !== payloadFingerprint) fail("IDEMPOTENCY_CONFLICT");
      return { room: locked, replayed: true, releaseIds: [] };
    }
    if (locked.version !== expectedVersion) fail("CONCURRENT_UPDATE");
    // Once a quote is on the table the itinerary is part of what was offered
    // and paid for: changing it here would void the quote, free a confirmed
    // hold and leave a paid room with no booking. Later changes go through a
    // manager, who moves the room back to availability first.
    if (!ITINERARY_EDITABLE_STATES.has(locked.state)) fail("INVALID_TRANSITION");
    const hold = await availabilityHoldWithTx(tx, roomId, true);
    if (hold && holdIsActive(hold.row.state)) {
      releaseIds = jsonArray<string>(hold.row.reservation_ids);
      await tx`
        UPDATE request_room_availability_holds
        SET state = 'released', released_at = now(), updated_at = now()
        WHERE id = ${hold.row.id}::uuid
          AND state IN ('preparing', 'held', 'confirming', 'confirmed')`;
    }
    const nextSnapshot = snapshotWithItinerary(locked.snapshot, itinerary);
    const planner = plannerForSnapshot(nextSnapshot);
    const [updated] = await tx<RoomRow[]>`
      UPDATE request_rooms
      SET snapshot = ${sqlJson(nextSnapshot)}, version = version + 1, updated_at = now()
      WHERE id = ${roomId}::uuid AND version = ${expectedVersion}
      RETURNING id, lead_id, actor_tg_id, state, version, snapshot, current_commitment_version, created_at, updated_at`;
    if (!updated) fail("CONCURRENT_UPDATE");
    await tx`
      UPDATE leads
      SET city = ${nextSnapshot.city}, date = ${nextSnapshot.date}
      WHERE id = ${locked.leadId}::uuid`;
    await tx`
      INSERT INTO request_room_events ${tx({
        room_id: roomId,
        idempotency_key: key,
        fingerprint: payloadFingerprint,
        from_state: locked.state,
        to_state: locked.state,
        actor_tg_id: actor.id,
        actor_role: actor.role,
        metadata: sqlJson({
          event: "itinerary_updated",
          plannerStatus: planner?.status ?? null,
        }),
      })}`;
    const room = await roomWithTx(tx, roomId);
    if (!room) fail("NOT_FOUND");
    return { room, replayed: false, releaseIds };
  });
  await releaseAvailabilityReservations(result.releaseIds);
  return { room: result.room, replayed: result.replayed };
}
