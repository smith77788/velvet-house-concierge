import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONFIRMATION_TTL_SECONDS,
  DEFAULT_HOLD_TTL_SECONDS,
  MAX_TTL_SECONDS,
  AvailabilityIntegrityError,
  normalizeAvailabilityConfirmationInput,
  normalizeAvailabilityHoldInput,
} from "./availability-integrity";

const base = {
  resourceKey: "profile:abc",
  startAt: "2026-10-15T10:00:00+03:00",
  endAt: "2026-10-15T11:00:00+03:00",
  idempotencyKey: "hold-20261015-1",
};

describe("availability integrity input contract", () => {
  it("canonicalizes instants and applies bounded TTL defaults", () => {
    expect(normalizeAvailabilityHoldInput(base)).toEqual({
      resourceKey: "profile:abc",
      startAt: "2026-10-15T07:00:00.000Z",
      endAt: "2026-10-15T08:00:00.000Z",
      idempotencyKey: "hold-20261015-1",
      holdTtlSeconds: DEFAULT_HOLD_TTL_SECONDS,
    });
    expect(
      normalizeAvailabilityConfirmationInput({
        reservationId: "550e8400-e29b-41d4-a716-446655440000",
        idempotencyKey: "confirm-20261015-1",
      }).confirmationTtlSeconds,
    ).toBe(DEFAULT_CONFIRMATION_TTL_SECONDS);
  });

  it("rejects overlapping-free invalid ranges and unsafe TTLs at the boundary", () => {
    expect(() => normalizeAvailabilityHoldInput({ ...base, endAt: base.startAt })).toThrowError(
      new AvailabilityIntegrityError("INVALID_TIME_RANGE"),
    );
    expect(() => normalizeAvailabilityHoldInput({ ...base, holdTtlSeconds: 0 })).toThrowError(
      new AvailabilityIntegrityError("INVALID_TTL"),
    );
    expect(() =>
      normalizeAvailabilityConfirmationInput({
        reservationId: "550e8400-e29b-41d4-a716-446655440000",
        idempotencyKey: "short",
      }),
    ).toThrowError(new AvailabilityIntegrityError("INVALID_IDEMPOTENCY_KEY"));
    expect(MAX_TTL_SECONDS).toBe(86_400);
  });

  it("requires a UUID for state-changing reservation operations", () => {
    expect(() =>
      normalizeAvailabilityConfirmationInput({
        reservationId: "not-a-uuid",
        idempotencyKey: "confirm-20261015-2",
      }),
    ).toThrowError(new AvailabilityIntegrityError("INVALID_RESERVATION_ID"));
  });
});
