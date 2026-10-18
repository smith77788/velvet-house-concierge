import { createHash } from "node:crypto";
import type { RequestRoomView } from "./request-room";

export type CommitmentGraphStatus = "safe" | "stale";

export type CommitmentGraphStaleReason =
  | "room_version_changed"
  | "commitment_changed"
  | "itinerary_changed"
  | "planner_changed"
  | "availability_hold_changed"
  | "availability_hold_missing"
  | "availability_hold_expiry_changed"
  | "availability_hold_state_changed"
  | "availability_hold_expired"
  | "availability_hold_inactive"
  | "availability_hold_invalid";

type RoomCommitment = RequestRoomView["commitments"][number];
type RoomHoldState = NonNullable<RequestRoomView["availabilityHold"]>["state"];

/** The commitment fields that can affect a quote-lock binding. */
export type CommitmentGraphCommitment = Pick<RoomCommitment, "version"> &
  Partial<Omit<RoomCommitment, "version" | "diff" | "createdAt">>;

/**
 * The graph only needs the durable hold identity and validity fields. The
 * shape deliberately accepts partial legacy rows so old callers can pass a
 * null/undefined hold without a migration.
 */
export type CommitmentGraphAvailabilityHold = {
  id?: string | null;
  state?: RoomHoldState | null;
  commitmentVersion?: number | null;
  legCount?: number | null;
  expiresAt?: string | Date | null;
  confirmedAt?: string | Date | null;
};

export type CommitmentGraphSnapshotInput = {
  roomVersion: number;
  activeCommitment?: CommitmentGraphCommitment | null;
  itineraryFingerprint?: string | null;
  plannerFingerprint?: string | null;
  availabilityHold?: CommitmentGraphAvailabilityHold | null;
};

export type CommitmentGraphHoldSnapshot = {
  id: string | null;
  state: RoomHoldState | null;
  commitmentVersion: number | null;
  legCount: number | null;
  expiresAt: string | null;
  confirmedAt: string | null;
};

export type CommitmentGraphSnapshot = {
  roomVersion: number;
  commitmentFingerprint: string | null;
  itineraryFingerprint: string | null;
  plannerFingerprint: string | null;
  availabilityHold: CommitmentGraphHoldSnapshot | null;
  availabilityHoldFingerprint: string | null;
  /** Hash of the complete graph payload, excluding time-derived status. */
  fingerprint: string;
  /** Self-check at construction time; the graph fingerprint never includes this value. */
  status: CommitmentGraphStatus;
  staleReasons: readonly CommitmentGraphStaleReason[];
};

export type CommitmentGraphComparison = {
  status: CommitmentGraphStatus;
  safe: boolean;
  staleReasons: readonly CommitmentGraphStaleReason[];
  source: CommitmentGraphSnapshot;
  current: CommitmentGraphSnapshot;
  sourceFingerprint: string;
  currentFingerprint: string;
};

const ACTIVE_HOLD_STATES: readonly RoomHoldState[] = [
  "preparing",
  "held",
  "confirming",
  "confirmed",
];

function canonicalize(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function fingerprint(value: unknown): string {
  return createHash("sha256").update(stableStringify(value), "utf8").digest("hex");
}

function normalizeDate(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function commitmentPayload(commitment: CommitmentGraphCommitment | null | undefined) {
  if (!commitment) return null;
  return {
    version: commitment.version,
    status: commitment.status ?? "active",
    city: commitment.city ?? null,
    date: commitment.date ?? null,
    duration: commitment.duration ?? null,
    availability: commitment.availability ?? "unconfirmed",
    amountMinor: commitment.amountMinor ?? null,
    currency: commitment.currency ?? null,
    paymentReference: commitment.paymentReference ?? null,
    paymentVerifiedAt: commitment.paymentVerifiedAt ?? null,
    validUntil: commitment.validUntil ?? null,
    notes: commitment.notes ?? null,
    plannerAcknowledged: commitment.plannerAcknowledged ?? false,
    plannerSnapshotHash: commitment.plannerSnapshotHash ?? null,
    serviceContract: commitment.serviceContract ?? [],
  };
}

function holdSnapshot(
  hold: CommitmentGraphAvailabilityHold | null | undefined,
): CommitmentGraphHoldSnapshot | null {
  if (hold == null) return null;
  return {
    id: hold.id ?? null,
    state: hold.state ?? null,
    commitmentVersion: hold.commitmentVersion ?? null,
    legCount: hold.legCount ?? null,
    expiresAt: normalizeDate(hold.expiresAt),
    confirmedAt: normalizeDate(hold.confirmedAt),
  };
}

function graphPayload(
  snapshot: Pick<
    CommitmentGraphSnapshot,
    | "roomVersion"
    | "commitmentFingerprint"
    | "itineraryFingerprint"
    | "plannerFingerprint"
    | "availabilityHold"
  >,
) {
  return {
    roomVersion: snapshot.roomVersion,
    commitmentFingerprint: snapshot.commitmentFingerprint,
    itineraryFingerprint: snapshot.itineraryFingerprint,
    plannerFingerprint: snapshot.plannerFingerprint,
    availabilityHold: snapshot.availabilityHold,
  };
}

function holdExpired(hold: CommitmentGraphHoldSnapshot, now: Date): boolean {
  if (hold.state === "expired") return true;
  if (!ACTIVE_HOLD_STATES.includes(hold.state as RoomHoldState)) return false;
  if (!hold.expiresAt) return false;
  return new Date(hold.expiresAt).getTime() <= now.getTime();
}

function selfStaleReasons(
  snapshot: CommitmentGraphSnapshot,
  now: Date,
): CommitmentGraphStaleReason[] {
  const hold = snapshot.availabilityHold;
  if (!hold) return [];
  if (holdExpired(hold, now)) return ["availability_hold_expired"];
  if (hold.state === "released") return ["availability_hold_inactive"];
  if (!hold.state || (ACTIVE_HOLD_STATES.includes(hold.state) && !hold.expiresAt))
    return ["availability_hold_invalid"];
  return [];
}

function asDate(now: Date | string | number | undefined): Date {
  if (now === undefined) return new Date();
  const date = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  return Number.isFinite(date.getTime()) ? date : new Date(0);
}

export function buildCommitmentGraphSnapshot(
  input: CommitmentGraphSnapshotInput,
  now?: Date | string | number,
): CommitmentGraphSnapshot {
  const availabilityHold = holdSnapshot(input.availabilityHold);
  const payload = {
    roomVersion: input.roomVersion,
    commitmentFingerprint: input.activeCommitment
      ? fingerprint(commitmentPayload(input.activeCommitment))
      : null,
    itineraryFingerprint: input.itineraryFingerprint ?? null,
    plannerFingerprint: input.plannerFingerprint ?? null,
    availabilityHold,
  } as const;
  const snapshot: CommitmentGraphSnapshot = {
    ...payload,
    availabilityHoldFingerprint: availabilityHold ? fingerprint(availabilityHold) : null,
    fingerprint: fingerprint(graphPayload(payload)),
    status: "safe",
    staleReasons: [],
  };
  const staleReasons = selfStaleReasons(snapshot, asDate(now));
  return {
    ...snapshot,
    status: staleReasons.length ? "stale" : "safe",
    staleReasons,
  };
}

export function commitmentGraphFromRoom(
  room: RequestRoomView,
  now?: Date | string | number,
): CommitmentGraphSnapshot {
  const activeCommitment = room.commitments.find((commitment) => commitment.status === "active");
  return buildCommitmentGraphSnapshot(
    {
      roomVersion: room.version,
      activeCommitment,
      itineraryFingerprint: room.snapshot.itinerary ? fingerprint(room.snapshot.itinerary) : null,
      plannerFingerprint: room.planner ? fingerprint(room.planner) : null,
      availabilityHold: room.availabilityHold,
    },
    now,
  );
}

function appendReason(
  reasons: CommitmentGraphStaleReason[],
  reason: CommitmentGraphStaleReason,
): void {
  if (!reasons.includes(reason)) reasons.push(reason);
}

function compareHolds(
  source: CommitmentGraphHoldSnapshot | null,
  current: CommitmentGraphHoldSnapshot | null,
  reasons: CommitmentGraphStaleReason[],
): void {
  if (!source && !current) return;
  if (!current) {
    appendReason(reasons, "availability_hold_missing");
    return;
  }
  if (!source) {
    appendReason(reasons, "availability_hold_changed");
    return;
  }
  if (source.state !== current.state) appendReason(reasons, "availability_hold_state_changed");
  if (source.expiresAt !== current.expiresAt)
    appendReason(reasons, "availability_hold_expiry_changed");
  if (
    source.id !== current.id ||
    source.commitmentVersion !== current.commitmentVersion ||
    source.legCount !== current.legCount ||
    source.confirmedAt !== current.confirmedAt
  )
    appendReason(reasons, "availability_hold_changed");
}

export function compareCommitmentGraphs(
  source: CommitmentGraphSnapshot,
  current: CommitmentGraphSnapshot,
  now?: Date | string | number,
): CommitmentGraphComparison {
  const reasons: CommitmentGraphStaleReason[] = [];
  if (source.roomVersion !== current.roomVersion) appendReason(reasons, "room_version_changed");
  if (source.commitmentFingerprint !== current.commitmentFingerprint)
    appendReason(reasons, "commitment_changed");
  if (source.itineraryFingerprint !== current.itineraryFingerprint)
    appendReason(reasons, "itinerary_changed");
  if (source.plannerFingerprint !== current.plannerFingerprint)
    appendReason(reasons, "planner_changed");
  compareHolds(source.availabilityHold, current.availabilityHold, reasons);
  for (const reason of selfStaleReasons(current, asDate(now))) appendReason(reasons, reason);

  const staleReasons = reasons;
  return {
    status: staleReasons.length ? "stale" : "safe",
    safe: staleReasons.length === 0,
    staleReasons,
    source,
    current,
    sourceFingerprint: source.fingerprint,
    currentFingerprint: current.fingerprint,
  };
}
