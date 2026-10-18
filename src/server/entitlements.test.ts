import { describe, expect, it } from "vitest";
import {
  ALL_CITY_SCOPE,
  applyEntitlementCommand,
  checkEntitlement,
  checkProfileEntitlement,
  graceExpiry,
  normalizeProfileCities,
  normalizeScope,
  renewExpiry,
  scopeCoversCities,
  type EntitlementRecord,
} from "./entitlements";

const NOW = "2026-01-01T00:00:00.000Z";

function grant(scope: string, expiresAt = "2026-02-01T00:00:00.000Z"): EntitlementRecord {
  return {
    id: `e-${scope}`,
    userId: 42,
    scope,
    expiresAt,
    graceUntil: "2026-02-04T00:00:00.000Z",
    status: "active",
    version: 1,
    source: "test",
    paymentReference: null,
  };
}

describe("entitlement policy", () => {
  it("normalizes all-city aliases and rejects unknown scopes", () => {
    expect(normalizeScope(" ALL-CITIES ")).toMatchObject({ ok: true, scope: ALL_CITY_SCOPE });
    expect(normalizeScope("dubai")).toMatchObject({ ok: true, scope: "dubai", kind: "city" });
    expect(normalizeScope("not-a-city")).toEqual({ ok: false, reason: "invalid_scope" });
    expect(normalizeScope("*")).toEqual({ ok: false, reason: "invalid_scope" });
  });

  it("inherits a city entitlement through every assigned city of a profile", () => {
    expect(
      normalizeProfileCities({ city_slug: "dubai", locations: [{ city_slug: "abu-dhabi" }] }),
    ).toEqual({
      cities: ["dubai", "abu-dhabi"],
      invalid: [],
    });
    expect(scopeCoversCities("dubai", ["dubai", "abu-dhabi"])).toBe(true);
    expect(
      checkProfileEntitlement([grant("abu-dhabi")], { citySlugs: ["dubai", "abu-dhabi"] }, NOW),
    ).toMatchObject({
      allowed: true,
      matchedScope: "abu-dhabi",
    });
  });

  it("allows a bounded grace period but fails closed after it", () => {
    expect(checkEntitlement([grant("dubai")], "dubai", "2026-02-02T00:00:00.000Z")).toMatchObject({
      allowed: true,
      state: "grace",
      reason: "grace",
    });
    expect(checkEntitlement([grant("dubai")], "dubai", "2026-02-05T00:00:00.000Z")).toMatchObject({
      allowed: false,
      state: "expired",
      failClosed: true,
    });
    expect(checkEntitlement([grant("dubai")], "unknown", NOW)).toMatchObject({
      allowed: false,
      reason: "invalid_scope",
      failClosed: true,
    });
  });

  it("extends from a live expiry and computes grace deterministically", () => {
    expect(renewExpiry("2026-01-10T00:00:00.000Z", 30, NOW)).toBe("2026-02-09T00:00:00.000Z");
    expect(renewExpiry("2025-12-01T00:00:00.000Z", 30, NOW)).toBe("2026-01-31T00:00:00.000Z");
    expect(graceExpiry("2026-02-01T00:00:00.000Z", 3)).toBe("2026-02-04T00:00:00.000Z");
  });
});

describe("pure entitlement lifecycle", () => {
  it("makes grant/revoke/refund retries idempotent and audit-ready", () => {
    const initial = { record: null, ledger: [] as { idempotencyKey: string; result: never }[] };
    const first = applyEntitlementCommand(
      initial,
      { action: "grant", userId: 42, scope: "dubai", days: 30, idempotencyKey: "pay-1" },
      NOW,
    );
    expect(first.result).toMatchObject({ ok: true, reason: "granted", audit: { replayed: false } });
    expect(first.result.entitlement?.scope).toBe("dubai");

    const replay = applyEntitlementCommand(
      first.state,
      {
        action: "grant",
        userId: 42,
        scope: "dubai",
        days: 30,
        idempotencyKey: "pay-1",
      },
      NOW,
    );
    expect(replay.result).toMatchObject({
      ok: true,
      reason: "replayed",
      audit: { replayed: true },
    });
    expect(replay.state.record?.expiresAt).toBe(first.state.record?.expiresAt);

    const refunded = applyEntitlementCommand(
      first.state,
      { action: "refund", userId: 42, scope: "dubai", days: 30, idempotencyKey: "refund-1" },
      NOW,
    );
    expect(refunded.result).toMatchObject({ ok: true, reason: "refunded" });
    expect(refunded.result.entitlement?.status).toBe("refunded");
    expect(refunded.result.audit.previousExpiresAt).toBe(first.state.record?.expiresAt);

    const revoked = applyEntitlementCommand(
      refunded.state,
      { action: "revoke", userId: 42, scope: "dubai", idempotencyKey: "revoke-1" },
      NOW,
    );
    expect(revoked.result).toMatchObject({ ok: true, reason: "revoked" });
    expect(checkEntitlement([revoked.state.record!], "dubai", NOW)).toMatchObject({
      allowed: false,
      reason: "revoked",
      failClosed: true,
    });
  });

  it("rejects invalid mutation input without opening access", () => {
    const result = applyEntitlementCommand(
      { record: null, ledger: [] },
      { action: "grant", userId: 42, scope: "not-a-city", days: 30, idempotencyKey: "bad" },
      NOW,
    );
    expect(result.result).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(result.state.record).toBeNull();
  });
});
