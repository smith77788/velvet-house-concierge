import { describe, expect, it } from "vitest";
import {
  REQUEST_ROOM_TRANSITIONS,
  canTransition,
  clientRequestRoomView,
  diffCommitment,
  isQuoteStale,
  type CommitmentConditions,
  type RequestRoomView,
  type RequestRoomState,
} from "./request-room";

const base: CommitmentConditions = {
  city: "Dubai",
  date: "2026-10-20",
  duration: "2 hours",
  availability: "confirmed",
  amountMinor: 1000,
  currency: "AED",
  paymentReference: null,
  paymentVerifiedAt: null,
  validUntil: "2026-10-21T00:00:00.000Z",
  notes: "",
  plannerAcknowledged: false,
  plannerSnapshotHash: null,
  serviceContract: [],
};

describe("private request room state machine", () => {
  it("keeps the allow-list explicit and terminal states closed", () => {
    expect(canTransition("received", "matching")).toBe(true);
    expect(canTransition("received", "payment")).toBe(false);
    expect(canTransition("completed", "cancelled")).toBe(false);
    expect(REQUEST_ROOM_TRANSITIONS.cancelled).toEqual([]);
  });

  it("computes a version diff without exposing actor data", () => {
    const next = { ...base, amountMinor: 1200, paymentReference: "manual-42" };
    expect(diffCommitment(base, next)).toMatchObject({
      amountMinor: { before: 1000, after: 1200 },
      paymentReference: { before: null, after: "manual-42" },
    });
    expect(Object.keys(diffCommitment(base, next))).not.toContain("createdBy");
  });

  it("treats a quote with an elapsed validity as stale", () => {
    expect(
      isQuoteStale(
        { ...base, validUntil: "2026-10-15T00:00:00.000Z" },
        Date.parse("2026-10-15T01:00:00Z"),
      ),
    ).toBe(true);
    expect(isQuoteStale({ ...base, validUntil: null }, Date.parse("2026-10-15T01:00:00Z"))).toBe(
      false,
    );
  });

  it("does not accidentally widen state values when iterating transitions", () => {
    const states: RequestRoomState[] = [
      "received",
      "clarification",
      "matching",
      "availability",
      "quote",
      "payment",
      "confirmed",
      "completed",
      "cancelled",
    ];
    expect(states).toHaveLength(9);
  });

  it("redacts manager payment references from the client projection", () => {
    const room = {
      id: "11111111-1111-4111-8111-111111111111",
      leadId: "22222222-2222-4222-8222-222222222222",
      state: "quote" as const,
      version: 2,
      snapshot: {
        profileId: null,
        profileName: "Profile",
        city: "Dubai",
        date: null,
        duration: null,
        language: null,
        notes: null,
        locale: "en" as const,
      },
      createdAt: "2026-10-15T00:00:00.000Z",
      updatedAt: "2026-10-15T00:00:00.000Z",
      currentCommitmentVersion: 1,
      commitments: [
        {
          ...base,
          paymentReference: "internal-manual-reference",
          version: 1,
          status: "active" as const,
          diff: { paymentReference: { before: null, after: "internal-manual-reference" } },
          createdAt: "2026-10-15T00:00:00.000Z",
        },
      ],
      planner: null,
      availabilityHold: null,
    } as RequestRoomView;
    const safe = clientRequestRoomView(room);
    expect(safe.commitments[0]?.paymentReference).toBeNull();
    expect(safe.commitments[0]?.diff.paymentReference).toBeUndefined();
    expect(room.commitments[0]?.paymentReference).toBe("internal-manual-reference");
  });
});
