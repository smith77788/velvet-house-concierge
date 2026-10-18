import { describe, expect, it } from "vitest";
import {
  buildContradictionLedger,
  createInMemoryContradictionLedgerStore,
  ledgerValueFingerprint,
  normalizeLedgerValue,
  recordLedgerClaim,
  resolveLedgerContradiction,
} from "./contradiction-ledger";

const base = {
  caseId: "case-001",
  key: "availability.window" as const,
  sourceKind: "manager" as const,
  sourceRefDigest: "sha256:source-1",
  observedAt: "2026-10-17T10:00:00.000Z",
  actor: "manager-1",
};

describe("contradiction ledger normalization", () => {
  it("normalizes values and persists only a fingerprint", async () => {
    expect(normalizeLedgerValue("  Dubai   EVENING\n")).toBe("dubai evening");
    expect(ledgerValueFingerprint(" Dubai evening ")).toMatch(/^sha256:[0-9a-f]{64}$/);
    const store = createInMemoryContradictionLedgerStore();
    const result = await recordLedgerClaim(
      { ...base, value: " Dubai evening ", idempotencyKey: "claim-1" },
      store,
    );
    expect(result.claim.valueFingerprint).toBe(ledgerValueFingerprint("dubai evening"));
    expect(result.claim).not.toHaveProperty("value");
    expect(result.snapshot.claims).toHaveLength(1);
  });

  it("rejects source references that are not opaque sha256-style digests", async () => {
    const store = createInMemoryContradictionLedgerStore();
    await expect(
      recordLedgerClaim(
        {
          ...base,
          sourceRefDigest: "passport number 123",
          value: "Dubai evening",
          idempotencyKey: "claim-invalid-digest",
        },
        store,
      ),
    ).rejects.toThrow("LEDGER_SOURCE_DIGEST_INVALID");
    await expect(
      recordLedgerClaim(
        {
          ...base,
          sourceRefDigest: "sha256:source value",
          value: "Dubai evening",
          idempotencyKey: "claim-invalid-space",
        },
        store,
      ),
    ).rejects.toThrow("LEDGER_SOURCE_DIGEST_INVALID");
  });

  it("preserves every claim and opens a contradiction without selecting a winner", async () => {
    const store = createInMemoryContradictionLedgerStore();
    await recordLedgerClaim({ ...base, value: "Dubai evening", idempotencyKey: "claim-1" }, store);
    const result = await recordLedgerClaim(
      { ...base, value: "Abu Dhabi evening", idempotencyKey: "claim-2", actor: "manager-2" },
      store,
    );
    expect(result.snapshot.claims).toHaveLength(2);
    expect(result.snapshot.contradictions).toHaveLength(1);
    expect(result.snapshot.contradictions[0]).toMatchObject({
      status: "open",
      key: "availability.window",
    });
    expect(result.snapshot.blockedActions).toEqual(["availability", "confirm"]);
    expect(result.snapshot.contradictions[0]?.resolution).toBeNull();
  });

  it("replays the same claim idempotency key and rejects a conflicting retry", async () => {
    const store = createInMemoryContradictionLedgerStore();
    const input = { ...base, value: "Dubai evening", idempotencyKey: "same-key" };
    const first = await recordLedgerClaim(input, store);
    const replay = await recordLedgerClaim(input, store);
    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    await expect(recordLedgerClaim({ ...input, value: "other value" }, store)).rejects.toThrow(
      "LEDGER_IDEMPOTENCY_CONFLICT",
    );
  });
});

describe("explicit human resolution", () => {
  it("resolves a contradiction while preserving the complete claim history", async () => {
    const store = createInMemoryContradictionLedgerStore();
    await recordLedgerClaim({ ...base, value: "Dubai evening", idempotencyKey: "claim-1" }, store);
    const open = await recordLedgerClaim(
      { ...base, value: "Abu Dhabi evening", idempotencyKey: "claim-2" },
      store,
    );
    const contradiction = open.snapshot.contradictions[0];
    const result = await resolveLedgerContradiction(
      {
        caseId: base.caseId,
        contradictionId: contradiction!.contradictionId,
        status: "resolved",
        selectedClaimId: contradiction!.claimIds[0],
        reason: "Manager checked the latest availability source.",
        actor: "manager-3",
        idempotencyKey: "resolve-1",
      },
      store,
    );
    expect(result.snapshot.claims).toHaveLength(2);
    expect(result.snapshot.contradictions[0]?.status).toBe("resolved");
    expect(result.snapshot.blockedActions).toEqual([]);
    expect(result.resolution.selectedClaimId).toBe(contradiction!.claimIds[0]);
  });

  it("fails closed when a resolution omits a selected claim or names another case", async () => {
    const store = createInMemoryContradictionLedgerStore();
    await recordLedgerClaim({ ...base, value: "Dubai evening", idempotencyKey: "claim-1" }, store);
    const open = await recordLedgerClaim(
      { ...base, value: "Abu Dhabi evening", idempotencyKey: "claim-2" },
      store,
    );
    const contradiction = open.snapshot.contradictions[0]!;
    await expect(
      resolveLedgerContradiction(
        {
          caseId: base.caseId,
          contradictionId: contradiction.contradictionId,
          status: "resolved",
          reason: "missing selection",
          actor: "manager-1",
          idempotencyKey: "resolve-1",
        },
        store,
      ),
    ).rejects.toThrow("LEDGER_SELECTED_CLAIM_REQUIRED");
    await expect(
      resolveLedgerContradiction(
        {
          caseId: base.caseId,
          contradictionId: contradiction.contradictionId,
          status: "resolved",
          selectedClaimId: "claim:other-case",
          reason: "wrong selection",
          actor: "manager-1",
          idempotencyKey: "resolve-2",
        },
        store,
      ),
    ).rejects.toThrow("LEDGER_SELECTED_CLAIM_INVALID");
  });

  it("does not manufacture contradictions for repeated equivalent claims", () => {
    const claim = {
      claimId: "claim:1",
      caseId: base.caseId,
      key: base.key,
      valueFingerprint: ledgerValueFingerprint("Dubai evening"),
      idempotencyKey: "claim-1",
      sourceKind: base.sourceKind,
      sourceRefDigest: base.sourceRefDigest,
      observedAt: base.observedAt,
      recordedAt: base.observedAt,
      actor: base.actor,
    };
    expect(
      buildContradictionLedger(base.caseId, [claim, { ...claim, claimId: "claim:2" }])
        .contradictions,
    ).toEqual([]);
  });
});
