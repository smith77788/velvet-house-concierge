import { describe, expect, it } from "vitest";
import {
  canQuoteTransition,
  ensureQuoteSnapshotIntegrity,
  isQuoteLockExpired,
  normalizeQuoteLines,
  normalizeQuoteSnapshot,
  quoteReferenceHash,
  quoteSnapshotHash,
  QuoteLockError,
  type QuoteLockView,
} from "./quote-lock";
import type { RequestRoomView } from "./request-room";

const room = {
  id: "11111111-1111-4111-8111-111111111111",
  leadId: "22222222-2222-4222-8222-222222222222",
  state: "quote",
  version: 9,
  snapshot: {
    profileId: "33333333-3333-4333-8333-333333333333",
    profileName: "Ava",
    city: "Dubai",
    date: "2026-10-20",
    duration: "2 hours",
    language: "English",
    notes: null,
    locale: "en",
  },
  createdAt: "2026-10-15T00:00:00.000Z",
  updatedAt: "2026-10-15T00:05:00.000Z",
  currentCommitmentVersion: 4,
  commitments: [
    {
      city: "Dubai",
      date: "2026-10-20",
      duration: "2 hours",
      availability: "confirmed",
      amountMinor: 1200,
      currency: "AED",
      paymentReference: null,
      paymentVerifiedAt: null,
      validUntil: "2026-10-20T10:00:00.000Z",
      notes: "",
      plannerAcknowledged: true,
      version: 4,
      status: "active",
      diff: {},
      createdAt: "2026-10-15T00:05:00.000Z",
    },
  ],
  planner: null,
} as RequestRoomView;

describe("Quote Lock contract", () => {
  it("allows only payment-safe forward transitions", () => {
    expect(canQuoteTransition("locked", "payment_pending")).toBe(true);
    expect(canQuoteTransition("payment_pending", "paid")).toBe(true);
    expect(canQuoteTransition("paid", "refund_pending")).toBe(true);
    expect(canQuoteTransition("refund_pending", "refunded")).toBe(true);
    expect(canQuoteTransition("paid", "refunded")).toBe(false);
    expect(canQuoteTransition("refunded", "paid")).toBe(false);
  });

  it("builds a canonical snapshot from the active confirmed commitment", () => {
    const snapshot = normalizeQuoteSnapshot(
      room,
      {
        lines: [{ label: "Concierge request", amountMinor: 1200 }],
        amountMinor: 1200,
        currency: "aed",
        validUntil: "2026-10-19T10:00:00.000Z",
      },
      Date.parse("2026-10-15T10:00:00.000Z"),
    );
    expect(snapshot).toMatchObject({
      requestRoomId: room.id,
      sourceRoomVersion: 9,
      sourceCommitmentVersion: 4,
      amountMinor: 1200,
      currency: "AED",
      city: "Dubai",
    });
    expect(snapshot.lines).toEqual([{ label: "Concierge request", amountMinor: 1200 }]);
  });

  it("rejects line-item totals or expiries that do not match the quote contract", () => {
    expect(() =>
      normalizeQuoteSnapshot(
        room,
        {
          lines: [{ label: "Wrong total", amountMinor: 1199 }],
          amountMinor: 1200,
          currency: "AED",
          validUntil: "2026-10-19T10:00:00.000Z",
        },
        Date.parse("2026-10-15T10:00:00.000Z"),
      ),
    ).toThrowError(new QuoteLockError("INVALID_QUOTE"));

    expect(() =>
      normalizeQuoteSnapshot(
        room,
        {
          lines: [{ label: "Too late", amountMinor: 1200 }],
          amountMinor: 1200,
          currency: "AED",
          validUntil: "2026-10-20T10:01:00.000Z",
        },
        Date.parse("2026-10-15T10:00:00.000Z"),
      ),
    ).toThrowError(new QuoteLockError("INVALID_QUOTE"));
  });

  it("detects expiry and protects the snapshot hash", () => {
    const snapshot = normalizeQuoteSnapshot(
      room,
      {
        lines: [{ label: "Concierge request", amountMinor: 1200 }],
        amountMinor: 1200,
        currency: "AED",
        validUntil: "2026-10-19T10:00:00.000Z",
      },
      Date.parse("2026-10-15T10:00:00.000Z"),
    );
    const view = {
      snapshot,
      snapshotHash: quoteSnapshotHash(snapshot),
    } as QuoteLockView;
    expect(isQuoteLockExpired(snapshot, Date.parse("2026-10-19T10:01:00.000Z"))).toBe(true);
    expect(ensureQuoteSnapshotIntegrity(view)).toBe(true);
    expect(
      ensureQuoteSnapshotIntegrity({
        ...view,
        snapshot: { ...snapshot, amountMinor: 1300 },
      }),
    ).toBe(false);
  });

  it("hashes payment references consistently without returning the raw reference", () => {
    expect(quoteReferenceHash(" provider-42 ")).toBe(quoteReferenceHash("provider-42"));
    expect(quoteReferenceHash("provider-42")).not.toContain("provider-42");
    expect(() => quoteReferenceHash(" ")).toThrowError(
      new QuoteLockError("PAYMENT_REFERENCE_REQUIRED"),
    );
    expect(normalizeQuoteLines([{ label: "One", amountMinor: 1 }])).toEqual([
      { label: "One", amountMinor: 1 },
    ]);
  });
});
