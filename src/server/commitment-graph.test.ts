import { describe, expect, it } from "vitest";
import {
  buildCommitmentGraphSnapshot,
  commitmentGraphFromRoom,
  compareCommitmentGraphs,
  type CommitmentGraphSnapshotInput,
} from "./commitment-graph";

const baseInput: CommitmentGraphSnapshotInput = {
  roomVersion: 7,
  activeCommitment: {
    version: 3,
    status: "active",
    city: "dubai",
    date: "2026-10-20",
    duration: "2h",
    availability: "confirmed",
    amountMinor: 50000,
    currency: "USD",
    paymentReference: null,
    paymentVerifiedAt: null,
    validUntil: "2026-10-20T12:00:00.000Z",
    notes: "confirmed",
    plannerAcknowledged: false,
    plannerSnapshotHash: "planner-1",
    serviceContract: [],
  },
  itineraryFingerprint: "itinerary-1",
  plannerFingerprint: "planner-1",
  availabilityHold: {
    id: "hold-1",
    state: "held",
    commitmentVersion: 3,
    legCount: 1,
    expiresAt: "2026-10-20T11:00:00.000Z",
    confirmedAt: null,
  },
};

const snapshot = (overrides: Partial<CommitmentGraphSnapshotInput> = {}) =>
  buildCommitmentGraphSnapshot({ ...baseInput, ...overrides }, "2026-10-20T10:00:00.000Z");

describe("commitment graph", () => {
  it("builds a deterministic graph and keeps an unchanged graph safe", () => {
    const first = snapshot();
    const second = snapshot();
    const comparison = compareCommitmentGraphs(first, second, "2026-10-20T10:30:00.000Z");

    expect(first.fingerprint).toBe(second.fingerprint);
    expect(first.availabilityHoldFingerprint).toHaveLength(64);
    expect(comparison).toMatchObject({ status: "safe", safe: true, staleReasons: [] });
  });

  it("marks an itinerary change stale", () => {
    const comparison = compareCommitmentGraphs(
      snapshot(),
      snapshot({ itineraryFingerprint: "itinerary-2" }),
      "2026-10-20T10:30:00.000Z",
    );

    expect(comparison.status).toBe("stale");
    expect(comparison.staleReasons).toEqual(["itinerary_changed"]);
  });

  it("marks an active commitment change stale", () => {
    const comparison = compareCommitmentGraphs(
      snapshot(),
      snapshot({
        activeCommitment: { ...baseInput.activeCommitment!, amountMinor: 55000 },
      }),
      "2026-10-20T10:30:00.000Z",
    );

    expect(comparison.staleReasons).toEqual(["commitment_changed"]);
  });

  it("reports hold expiry and state changes as typed reasons", () => {
    const expiry = compareCommitmentGraphs(
      snapshot(),
      snapshot({
        availabilityHold: { ...baseInput.availabilityHold!, expiresAt: "2026-10-20T10:15:00.000Z" },
      }),
      "2026-10-20T10:30:00.000Z",
    );
    const state = compareCommitmentGraphs(
      snapshot(),
      snapshot({ availabilityHold: { ...baseInput.availabilityHold!, state: "released" } }),
      "2026-10-20T10:30:00.000Z",
    );

    expect(expiry.staleReasons).toEqual([
      "availability_hold_expiry_changed",
      "availability_hold_expired",
    ]);
    expect(state.staleReasons).toEqual([
      "availability_hold_state_changed",
      "availability_hold_inactive",
    ]);
  });

  it("treats null and undefined holds as the same backward-compatible absence", () => {
    const nullHold = snapshot({ availabilityHold: null });
    const undefinedHold = snapshot({ availabilityHold: undefined });
    const comparison = compareCommitmentGraphs(nullHold, undefinedHold);

    expect(nullHold.availabilityHold).toBeNull();
    expect(undefinedHold.availabilityHold).toBeNull();
    expect(comparison).toMatchObject({ status: "safe", safe: true, staleReasons: [] });
  });

  it("derives itinerary and planner fingerprints from a Request Room view", () => {
    const room = {
      id: "room-1",
      leadId: "lead-1",
      state: "quote",
      version: 4,
      snapshot: { itinerary: { legs: [{ citySlug: "dubai", startAt: "a", endAt: "b" }] } },
      createdAt: "2026-10-20T08:00:00.000Z",
      updatedAt: "2026-10-20T09:00:00.000Z",
      currentCommitmentVersion: 3,
      commitments: [],
      planner: null,
      availabilityHold: undefined,
    } as never;

    const graph = commitmentGraphFromRoom(room);
    expect(graph.roomVersion).toBe(4);
    expect(graph.itineraryFingerprint).toHaveLength(64);
    expect(graph.plannerFingerprint).toBeNull();
  });
});
