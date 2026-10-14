import { describe, expect, it } from "vitest";
import {
  DEFAULT_SAFETY_CHECKIN_TTL_SECONDS,
  MAX_SAFETY_CHECKIN_TTL_SECONDS,
  MIN_SAFETY_CHECKIN_TTL_SECONDS,
  normalizeSafetyCheckinActionInput,
  normalizeSafetyCheckinKey,
  normalizeStartSafetyCheckinInput,
  SafetyCheckinError,
} from "./safety-checkin";

describe("safety check-in input contract", () => {
  it("normalizes the default TTL", () => {
    expect(
      normalizeStartSafetyCheckinInput({ userId: 1001, idempotencyKey: "checkin-20261015-1" }),
    ).toEqual({
      userId: 1001,
      idempotencyKey: "checkin-20261015-1",
      ttlSeconds: DEFAULT_SAFETY_CHECKIN_TTL_SECONDS,
    });
  });
  it("accepts only bounded TTL values", () => {
    expect(
      normalizeStartSafetyCheckinInput({
        userId: 1001,
        idempotencyKey: "checkin-20261015-2",
        ttlSeconds: MIN_SAFETY_CHECKIN_TTL_SECONDS,
      }).ttlSeconds,
    ).toBe(MIN_SAFETY_CHECKIN_TTL_SECONDS);
    expect(
      normalizeStartSafetyCheckinInput({
        userId: 1001,
        idempotencyKey: "checkin-20261015-3",
        ttlSeconds: MAX_SAFETY_CHECKIN_TTL_SECONDS,
      }).ttlSeconds,
    ).toBe(MAX_SAFETY_CHECKIN_TTL_SECONDS);
    expect(() =>
      normalizeStartSafetyCheckinInput({
        userId: 1001,
        idempotencyKey: "checkin-20261015-4",
        ttlSeconds: 0,
      }),
    ).toThrowError(new SafetyCheckinError("INVALID_TTL"));
  });
  it("rejects unsafe keys and malformed session ids", () => {
    expect(() => normalizeSafetyCheckinKey("short")).toThrowError(
      new SafetyCheckinError("INVALID_IDEMPOTENCY_KEY"),
    );
    expect(() => normalizeSafetyCheckinKey("bad key-2026")).toThrowError(
      new SafetyCheckinError("INVALID_IDEMPOTENCY_KEY"),
    );
    expect(() =>
      normalizeSafetyCheckinActionInput({
        userId: 1001,
        sessionId: "not-a-uuid",
        idempotencyKey: "action-20261015-1",
      }),
    ).toThrowError(new SafetyCheckinError("INVALID_SESSION_ID"));
  });
  it("does not accept invalid Telegram user ids", () => {
    expect(() =>
      normalizeStartSafetyCheckinInput({ userId: 0, idempotencyKey: "checkin-20261015-5" }),
    ).toThrowError(new SafetyCheckinError("INVALID_USER_ID"));
  });
});
