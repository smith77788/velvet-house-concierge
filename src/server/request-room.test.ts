import { describe, expect, it } from "vitest";
import {
  REQUEST_ROOM_TRANSITIONS,
  canTransition,
  diffCommitment,
  isQuoteStale,
  type CommitmentConditions,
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
});
