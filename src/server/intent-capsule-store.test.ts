import { describe, expect, it } from "vitest";
import {
  IntentCapsuleStoreError,
  __intentCapsuleStoreInternals,
  intentCapsuleOwnerDigest,
  intentCapsuleStoragePayload,
} from "./intent-capsule-store";
import { createIntentCapsule, upsertIntentField } from "./intent-capsule";

const at = new Date("2026-10-17T10:00:00.000Z");

describe("intent capsule durable adapter boundaries", () => {
  it("stores only structured capsule data and never the owner binding", () => {
    const capsule = upsertIntentField(
      createIntentCapsule({ ownerKey: "telegram:42", id: "intent-test-2", now: at }),
      {
        expectedRevision: 1,
        value: { kind: "city", citySlug: "dubai" },
        source: "user",
        visibility: "shared",
        confidence: 1,
        now: at,
        fieldId: "field-city-store-1",
      },
    );
    const payload = intentCapsuleStoragePayload(capsule) as Record<string, unknown>;
    expect(payload).not.toHaveProperty("ownerKey");
    expect(JSON.stringify(payload)).not.toContain("telegram:42");
    expect(intentCapsuleOwnerDigest("telegram:42")).toHaveLength(64);
    expect(intentCapsuleOwnerDigest("telegram:42")).not.toContain("42");
  });

  it("restores a payload only with an explicit actor binding", () => {
    const capsule = createIntentCapsule({ ownerKey: "telegram:42", id: "intent-test-3", now: at });
    const payload = intentCapsuleStoragePayload(capsule);
    const restored = __intentCapsuleStoreInternals.restorePayload(payload, "telegram:42");
    expect(restored.ownerKey).toBe("telegram:42");
    expect(() => __intentCapsuleStoreInternals.restorePayload(payload, "")).toThrow(
      new IntentCapsuleStoreError("INVALID_CAPSULE"),
    );
  });

  it("rejects malformed ids and short idempotency keys before database access", () => {
    expect(() => __intentCapsuleStoreInternals.capsuleId("not-an-intent-id")).toThrow(
      new IntentCapsuleStoreError("INVALID_CAPSULE_ID"),
    );
    expect(() => __intentCapsuleStoreInternals.operationKey("short")).toThrow(
      new IntentCapsuleStoreError("INVALID_OPERATION_KEY"),
    );
  });
});
