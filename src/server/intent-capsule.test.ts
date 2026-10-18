import { describe, expect, it } from "vitest";
import {
  createIntentCapsule,
  intentCapsuleFingerprint,
  legacyIntentCapsuleFingerprint,
  projectIntentCapsule,
  revokeIntentCapsule,
  revokeIntentField,
  upsertIntentField,
} from "./intent-capsule";

const at = new Date("2026-10-17T10:00:00.000Z");

function capsule() {
  return createIntentCapsule({ ownerKey: "telegram:42", now: at, id: "intent-test-1" });
}

describe("intent capsule", () => {
  it("keeps its fingerprint when JSONB reorders the keys", () => {
    const stored = upsertIntentField(capsule(), {
      expectedRevision: 1,
      value: { kind: "city", citySlug: "dubai" },
      source: "user",
      visibility: "shared",
      confidence: 1,
      now: at,
      fieldId: "field-city-1",
    });
    const reverse = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(reverse)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value)
                .reverse()
                .map(([k, v]) => [k, reverse(v)]),
            )
          : value;
    const reread = reverse(stored) as typeof stored;
    expect(intentCapsuleFingerprint(reread)).toBe(intentCapsuleFingerprint(stored));
    const legacy = JSON.parse(JSON.stringify(stored)) as typeof stored;
    expect(legacyIntentCapsuleFingerprint(legacy)).toBe(legacyIntentCapsuleFingerprint(stored));
  });

  it("keeps fields short-lived and never outlives the capsule", () => {
    const result = upsertIntentField(capsule(), {
      expectedRevision: 1,
      value: { kind: "city", citySlug: "dubai" },
      source: "user",
      visibility: "shared",
      confidence: 1,
      ttlMs: 24 * 60 * 60 * 1000,
      now: at,
      fieldId: "field-city-1",
    });
    expect(result.expiresAt).toBe("2026-10-17T10:30:00.000Z");
    expect(result.revision).toBe(2);
  });

  it("redacts private fields from managers and system consumers", () => {
    let result = upsertIntentField(capsule(), {
      expectedRevision: 1,
      value: { kind: "city", citySlug: "dubai" },
      source: "user",
      visibility: "shared",
      confidence: 1,
      now: at,
      fieldId: "field-city-2",
    });
    result = upsertIntentField(result, {
      expectedRevision: 2,
      value: { kind: "language", language: "English" },
      source: "user",
      visibility: "private",
      confidence: 1,
      now: at,
      fieldId: "field-language-2",
    });
    expect(
      projectIntentCapsule(result, "manager", at).fields.map((field) => field.value.kind),
    ).toEqual(["city"]);
    expect(
      projectIntentCapsule(result, "system", at).fields.map((field) => field.value.kind),
    ).toEqual(["city"]);
  });

  it("marks concierge-derived or low-confidence fields for confirmation", () => {
    const result = upsertIntentField(capsule(), {
      expectedRevision: 1,
      value: { kind: "date_window", from: "2026-10-20", to: "2026-10-21" },
      source: "concierge",
      visibility: "manager",
      confidence: 0.72,
      now: at,
    });
    const projection = projectIntentCapsule(result, "manager", at);
    expect(projection.ambiguous).toEqual(["date_window"]);
    expect(projection.fields[0].needsConfirmation).toBe(true);
  });

  it("fails closed on stale revisions and duplicate kinds", () => {
    const base = capsule();
    expect(() =>
      upsertIntentField(base, {
        expectedRevision: 0,
        value: { kind: "city", citySlug: "dubai" },
        source: "user",
        visibility: "shared",
        confidence: 1,
        now: at,
      }),
    ).toThrow("STALE_REVISION");
    const once = upsertIntentField(base, {
      expectedRevision: 1,
      value: { kind: "city", citySlug: "dubai" },
      source: "user",
      visibility: "shared",
      confidence: 1,
      now: at,
    });
    expect(() =>
      upsertIntentField(once, {
        expectedRevision: 2,
        value: { kind: "city", citySlug: "abu-dhabi" },
        source: "user",
        visibility: "shared",
        confidence: 1,
        now: at,
      }),
    ).toThrow("DUPLICATE_KIND");
  });

  it("revokes individual fields and the whole capsule without deleting history", () => {
    const once = upsertIntentField(capsule(), {
      expectedRevision: 1,
      value: { kind: "city", citySlug: "dubai" },
      source: "user",
      visibility: "shared",
      confidence: 1,
      now: at,
      fieldId: "field-revoke-1",
    });
    const fieldRevoked = revokeIntentField(once, {
      expectedRevision: 2,
      fieldId: "field-revoke-1",
      now: at,
    });
    expect(fieldRevoked.fields[0].revokedAt).toBe(at.toISOString());
    expect(projectIntentCapsule(fieldRevoked, "owner", at).fields).toEqual([]);
    const capsuleRevoked = revokeIntentCapsule(fieldRevoked, at);
    expect(capsuleRevoked.revokedAt).toBe(at.toISOString());
    expect(capsuleRevoked.fields).toHaveLength(1);
  });

  it("produces a stable fingerprint for the same revision", () => {
    const result = upsertIntentField(capsule(), {
      expectedRevision: 1,
      value: { kind: "locale", locale: "en" },
      source: "user",
      visibility: "shared",
      confidence: 1,
      now: at,
      fieldId: "field-fingerprint-1",
    });
    expect(intentCapsuleFingerprint(result)).toBe(intentCapsuleFingerprint(result));
    expect(intentCapsuleFingerprint(result)).toHaveLength(64);
  });
});
