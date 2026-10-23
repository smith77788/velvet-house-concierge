import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  MinimalDisclosureError,
  authorizeDisclosure,
  createInMemoryDisclosureStore,
  issueDisclosureCapability,
  normalizeTrustedIssuers,
  revokeDisclosure,
} from "./minimal-disclosure";

const trusted = normalizeTrustedIssuers(["issuer:manager"]);
const base = {
  caseId: "case-001",
  claimCode: "trust.reviewed" as const,
  audience: "guest" as const,
  purpose: "request-room" as const,
  issuerRef: "issuer:manager",
  evidenceDigest: "sha256:evidence-1",
  expiresAt: "2026-10-20T10:00:00.000Z",
  idempotencyKey: "disclosure-1",
};

describe("minimal disclosure exchange", () => {
  // Calls without an explicit time use "now"; pin it inside the fixtures'
  // validity window so the suite does not expire with the calendar.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-17T12:00:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("issues an opaque capability without source fields", async () => {
    const store = createInMemoryDisclosureStore();
    const result = await issueDisclosureCapability(
      base,
      store,
      trusted,
      new Date("2026-10-17T10:00:00.000Z"),
    );
    expect(result.replayed).toBe(false);
    expect(result.capability.sourceFields).toEqual([]);
    expect(result.claim).not.toHaveProperty("source");
    expect(result.claim).not.toHaveProperty("value");
  });

  it("authorizes only the exact audience and purpose", async () => {
    const store = createInMemoryDisclosureStore();
    const issued = await issueDisclosureCapability(
      base,
      store,
      trusted,
      new Date("2026-10-17T10:00:00.000Z"),
    );
    await expect(
      authorizeDisclosure(
        issued.capability.capabilityId,
        "guest",
        "request-room",
        store,
        trusted,
        new Date("2026-10-17T11:00:00.000Z"),
      ),
    ).resolves.toMatchObject({ ok: true, claimCode: "trust.reviewed", sourceFields: [] });
    await expect(
      authorizeDisclosure(
        issued.capability.capabilityId,
        "manager",
        "request-room",
        store,
        trusted,
        new Date("2026-10-17T11:00:00.000Z"),
      ),
    ).resolves.toEqual({ ok: false, reason: "AUDIENCE_MISMATCH" });
    await expect(
      authorizeDisclosure(
        issued.capability.capabilityId,
        "guest",
        "quote-review",
        store,
        trusted,
        new Date("2026-10-17T11:00:00.000Z"),
      ),
    ).resolves.toEqual({ ok: false, reason: "PURPOSE_MISMATCH" });
  });

  it("fails closed for unknown issuers and never persists the claim", async () => {
    const store = createInMemoryDisclosureStore();
    await expect(
      issueDisclosureCapability({ ...base, issuerRef: "issuer:unknown" }, store, trusted),
    ).rejects.toThrow(new MinimalDisclosureError("ISSUER_NOT_TRUSTED"));
    expect(await store.inspect("missing")).toBeNull();
  });

  it("rejects raw evidence text instead of persisting it as a digest", async () => {
    const store = createInMemoryDisclosureStore();
    await expect(
      issueDisclosureCapability({ ...base, evidenceDigest: "passport number 123" }, store, trusted),
    ).rejects.toThrow(new MinimalDisclosureError("EVIDENCE_DIGEST_INVALID"));
    expect(await store.inspect("missing")).toBeNull();
  });

  it("rejects expiry outside the bounded window and expired authorization", async () => {
    const store = createInMemoryDisclosureStore();
    await expect(
      issueDisclosureCapability(
        { ...base, expiresAt: "2027-01-01T00:00:00.000Z" },
        store,
        trusted,
        new Date("2026-10-17T10:00:00.000Z"),
      ),
    ).rejects.toThrow("EXPIRY_INVALID");
    const issued = await issueDisclosureCapability(
      base,
      store,
      trusted,
      new Date("2026-10-17T10:00:00.000Z"),
    );
    await expect(
      authorizeDisclosure(
        issued.capability.capabilityId,
        "guest",
        "request-room",
        store,
        trusted,
        new Date("2026-10-20T10:00:00.000Z"),
      ),
    ).resolves.toEqual({ ok: false, reason: "EXPIRED" });
  });

  it("revocation wins immediately and is idempotent", async () => {
    const store = createInMemoryDisclosureStore();
    const issued = await issueDisclosureCapability(
      base,
      store,
      trusted,
      new Date("2026-10-17T10:00:00.000Z"),
    );
    const input = {
      capabilityId: issued.capability.capabilityId,
      actor: "telegram:42",
      reason: "Source review withdrawn.",
      idempotencyKey: "revoke-1",
    };
    const first = await revokeDisclosure(input, store, new Date("2026-10-17T11:00:00.000Z"));
    const replay = await revokeDisclosure(input, store, new Date("2026-10-17T12:00:00.000Z"));
    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    await expect(
      authorizeDisclosure(issued.capability.capabilityId, "guest", "request-room", store, trusted),
    ).resolves.toEqual({ ok: false, reason: "REVOKED" });
  });

  it("replays an identical issue and rejects a changed idempotency payload", async () => {
    const store = createInMemoryDisclosureStore();
    const first = await issueDisclosureCapability(
      base,
      store,
      trusted,
      new Date("2026-10-17T10:00:00.000Z"),
    );
    const replay = await issueDisclosureCapability(
      base,
      store,
      trusted,
      new Date("2026-10-17T11:00:00.000Z"),
    );
    expect(replay.replayed).toBe(true);
    expect(replay.capability.capabilityId).toBe(first.capability.capabilityId);
    await expect(
      issueDisclosureCapability(
        { ...base, purpose: "quote-review" },
        store,
        trusted,
        new Date("2026-10-17T12:00:00.000Z"),
      ),
    ).rejects.toThrow("DISCLOSURE_IDEMPOTENCY_CONFLICT");
  });
});
