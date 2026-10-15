import { createHash } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { dbAvailable, ensureSchema, sql } from "./db";
import { changeLeadStatus } from "./inquiry";
import { notifyAdminsQueued } from "./inquiry";
import { webAppUrl } from "./webapp-url";
import { getBusyDays } from "./calendar";
import { getCity } from "@/lib/cities";
import {
  planMultiCityItinerary,
  type MultiCityPlannerInput,
  type MultiCityPlannerResult,
} from "./multi-city-planner";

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
};

export type CommitmentDiff = Record<
  keyof CommitmentConditions,
  { before: string | number | boolean | null; after: string | number | boolean | null } | undefined
>;

export type RequestRoomCommitment = CommitmentConditions & {
  version: number;
  status: "active" | "superseded";
  diff: CommitmentDiff;
  createdAt: string;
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
      | "PLANNER_CONFLICT"
      | "PLANNER_NEEDS_CONCIERGE"
      | "INVALID_ITINERARY"
      | "PLANNER_COMMITMENT_STALE",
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
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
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

function hashPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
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

function mapRoom(row: RoomRow, commitments: RequestRoomCommitment[] = []): RequestRoomView {
  return {
    id: row.id,
    leadId: row.lead_id,
    state: row.state,
    version: row.version,
    snapshot: row.snapshot,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    currentCommitmentVersion: row.current_commitment_version,
    commitments,
    planner: plannerForSnapshot(row.snapshot),
  };
}

function mapCommitment(row: CommitmentRow): RequestRoomCommitment {
  const conditions = normalizeConditions(row.conditions);
  return {
    ...conditions,
    version: row.version,
    status: row.status,
    diff: row.diff,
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
    if (before !== after) diff[key] = { before, after };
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
  return mapRoom(row, commitments.map(mapCommitment));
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
  const persistedSnapshot = snapshotWithItinerary(snapshot, snapshot.itinerary);
  const profileId =
    persistedSnapshot.profileId && /^[0-9a-f-]{36}$/i.test(persistedSnapshot.profileId)
      ? persistedSnapshot.profileId
      : null;
  const [profile] = profileId
    ? await sql()<{ id: string }[]>`
        SELECT id FROM profiles WHERE id = ${profileId}::uuid LIMIT 1`
    : [];
  const linkedProfileId = profile?.id ?? null;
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
        contact: `Telegram ID ${actorId}`,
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
        snapshot: JSON.stringify(persistedSnapshot),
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
        metadata: JSON.stringify({ event: "created" }),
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
        `Профиль: <b>${persistedSnapshot.profileName}</b>`,
        `Город: ${persistedSnapshot.city}`,
        persistedSnapshot.date ? `Дата: ${persistedSnapshot.date}` : null,
        "Цена и наличие не определялись автоматически — подтвердите условия в комнате.",
      ]
        .filter(Boolean)
        .join("\n"),
      markup,
    );
  }
  return result;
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
  const result = await sql().begin(async (tx) => {
    const [event] = await tx<{ fingerprint: string }[]>`
      SELECT fingerprint FROM request_room_events
      WHERE room_id = ${roomId}::uuid AND idempotency_key = ${key} LIMIT 1`;
    const locked = await roomWithTx(tx, roomId, true);
    if (!locked) fail("NOT_FOUND");
    if (event) {
      if (event.fingerprint !== payloadFingerprint) fail("IDEMPOTENCY_CONFLICT");
      return { room: locked, replayed: true };
    }
    const [owner] = await tx<{ actor_tg_id: number | string }[]>`
      SELECT actor_tg_id FROM request_rooms WHERE id = ${roomId}::uuid FOR UPDATE`;
    if (actor.role === "client" && Number(owner?.actor_tg_id) !== actor.id) fail("FORBIDDEN");
    if (actor.role === "client" && to !== "cancelled") fail("FORBIDDEN");
    if (locked.version !== expectedVersion) fail("CONCURRENT_UPDATE");
    assertTransition(locked, to);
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
        metadata: JSON.stringify({}),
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
    return { room, replayed: false };
  });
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
  return await sql().begin(async (tx) => {
    const [existing] = await tx<CommitmentRow[]>`
      SELECT room_id, version, status, conditions, diff, created_by, created_at
      FROM request_room_commitments WHERE room_id = ${roomId}::uuid AND idempotency_key = ${key} LIMIT 1`;
    const locked = await roomWithTx(tx, roomId, true);
    if (!locked) fail("NOT_FOUND");
    const conditions = {
      ...baseConditions,
      plannerSnapshotHash: plannerSnapshotHash(locked.snapshot),
    };
    if (existing) {
      if (hashPayload(existing.conditions) !== hashPayload(conditions))
        fail("IDEMPOTENCY_CONFLICT");
      const commitment = mapCommitment(existing);
      const room = await roomWithTx(tx, roomId);
      return { room: room!, commitment, replayed: true };
    }
    if (locked.version !== expectedVersion) fail("CONCURRENT_UPDATE");
    if (locked.state === "completed" || locked.state === "cancelled") fail("INVALID_TRANSITION");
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
        conditions: JSON.stringify(conditions),
        diff: JSON.stringify(diffCommitment(previous, conditions)),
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
        metadata: JSON.stringify({ event: "commitment_created", version }),
      })}`;
    const room = await roomWithTx(tx, roomId);
    return { room: room!, commitment: mapCommitment(row), replayed: false };
  });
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
  return await sql().begin(async (tx) => {
    const [event] = await tx<{ fingerprint: string }[]>`
      SELECT fingerprint FROM request_room_events
      WHERE room_id = ${roomId}::uuid AND idempotency_key = ${key} LIMIT 1`;
    const locked = await roomWithTx(tx, roomId, true);
    if (!locked) fail("NOT_FOUND");
    if (event) {
      if (event.fingerprint !== payloadFingerprint) fail("IDEMPOTENCY_CONFLICT");
      return { room: locked, replayed: true };
    }
    const [owner] = await tx<{ actor_tg_id: number | string }[]>`
      SELECT actor_tg_id FROM request_rooms WHERE id = ${roomId}::uuid FOR UPDATE`;
    if (actor.role === "client" && Number(owner?.actor_tg_id) !== actor.id) fail("FORBIDDEN");
    if (locked.version !== expectedVersion) fail("CONCURRENT_UPDATE");
    if (locked.state === "completed" || locked.state === "cancelled") fail("INVALID_TRANSITION");
    const nextSnapshot = snapshotWithItinerary(locked.snapshot, itinerary);
    const planner = plannerForSnapshot(nextSnapshot);
    const [updated] = await tx<RoomRow[]>`
      UPDATE request_rooms
      SET snapshot = ${JSON.stringify(nextSnapshot)}, version = version + 1, updated_at = now()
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
        metadata: JSON.stringify({
          event: "itinerary_updated",
          plannerStatus: planner?.status ?? null,
        }),
      })}`;
    const room = await roomWithTx(tx, roomId);
    if (!room) fail("NOT_FOUND");
    return { room, replayed: false };
  });
}
