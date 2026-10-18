import { describe, expect, it } from "vitest";
import {
  assertCaseWorkTransition,
  authorizeCaseWorkActor,
  buildCaseWorkProjection,
  canTransitionCaseWorkStatus,
  caseWorkTokenHash,
  CaseWorkLedgerError,
  getCaseWorkItem,
  summarizeCaseWorkEvents,
  validateCaseWorkExecution,
} from "./case-work-ledger";
import { buildCaseTruthSnapshot } from "./case-truth";
import { deriveStateWorkKernel, type StateDerivedWorkInput } from "./state-derived-work-kernel";

const input = (
  overrides: Partial<StateDerivedWorkInput> = {},
  snapshotVersion = 7,
  state = "payment",
): StateDerivedWorkInput => ({
  snapshot: buildCaseTruthSnapshot({
    caseId: "ledger-case-1",
    version: snapshotVersion,
    evaluatedAt: "2026-10-17T10:00:00.000Z",
    state,
    profile: { id: "redacted", name: null },
    signals: [
      {
        key: "trust",
        status: "verified",
        source: "test",
        observedAt: "2026-10-17T09:00:00.000Z",
        validUntil: null,
      },
      {
        key: "consent",
        status: "verified",
        source: "test",
        observedAt: "2026-10-17T09:00:00.000Z",
        validUntil: null,
      },
      {
        key: "services",
        status: "verified",
        source: "test",
        observedAt: "2026-10-17T09:00:00.000Z",
        validUntil: null,
      },
      {
        key: "availability",
        status: "verified",
        source: "test",
        observedAt: "2026-10-17T09:00:00.000Z",
        validUntil: null,
      },
    ],
    planner: "not_requested",
    payment: "verified",
    activeHold: true,
    commitmentValidUntil: "2026-10-18T10:00:00.000Z",
  }),
  disclosure: "current",
  quote: "bound",
  serviceContract: "current",
  payment: "verified",
  contradiction: "none",
  ...overrides,
});

describe("case work lease and audit ledger", () => {
  it("projects only an available action and requires a guest binding", () => {
    const plan = deriveStateWorkKernel(input({}, 7, "availability"));
    expect(() => buildCaseWorkProjection({ plan, now: new Date("2026-10-17T10:01:00Z") })).toThrow(
      new CaseWorkLedgerError("GUEST_BINDING_REQUIRED"),
    );
    const projection = buildCaseWorkProjection({
      plan,
      guestActorId: "guest-501",
      now: new Date("2026-10-17T10:01:00Z"),
    });
    expect(projection).toMatchObject({
      caseId: "ledger-case-1",
      caseVersion: 7,
      actionCode: "show_options",
      owner: "guest",
      requiredPermission: "none",
    });
    expect(projection.actionTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(projection)).not.toContain("redacted");
  });

  it("binds actors to the owner role and exact manager permission", () => {
    const managerItem = {
      owner: "manager" as const,
      requiredPermission: "moderation" as const,
      guestActorId: "guest-501",
    };
    expect(authorizeCaseWorkActor(managerItem, { id: "guest-501", role: "guest" })).toEqual({
      ok: false,
      reason: "OWNER_MISMATCH",
    });
    expect(authorizeCaseWorkActor(managerItem, { id: "manager-1", role: "manager" })).toEqual({
      ok: false,
      reason: "PERMISSION_REQUIRED",
    });
    expect(
      authorizeCaseWorkActor(managerItem, {
        id: "manager-1",
        role: "manager",
        permissions: ["moderation"],
      }),
    ).toEqual({ ok: true });
    expect(authorizeCaseWorkActor(managerItem, { id: "kernel", role: "system" })).toEqual({
      ok: true,
    });
  });

  it("rejects stale plans and token replay before a side effect", () => {
    const firstPlan = deriveStateWorkKernel(input());
    const projection = buildCaseWorkProjection({
      plan: firstPlan,
      guestActorId: "guest-501",
      now: new Date("2026-10-17T10:01:00Z"),
    });
    const stalePlan = deriveStateWorkKernel(input({}, 8));
    expect(
      validateCaseWorkExecution(
        projection,
        stalePlan,
        firstPlan.primary.actionToken!,
        new Date("2026-10-17T10:01:00Z"),
      ),
    ).toEqual({ ok: false, reason: "STALE_CASE" });
    expect(
      validateCaseWorkExecution(
        projection,
        firstPlan,
        "wk_wrong-token",
        new Date("2026-10-17T10:01:00Z"),
      ),
    ).toEqual({ ok: false, reason: "TOKEN_MISMATCH" });
  });

  it("keeps terminal states terminal and exposes lease recovery transitions", () => {
    expect(canTransitionCaseWorkStatus("leased", "queued")).toBe(true);
    expect(canTransitionCaseWorkStatus("leased", "expired")).toBe(true);
    expect(canTransitionCaseWorkStatus("completed", "queued")).toBe(false);
    expect(() => assertCaseWorkTransition("cancelled", "leased")).toThrow(
      new CaseWorkLedgerError("INVALID_TRANSITION"),
    );
  });

  it("produces privacy-safe, measurable operational metrics", () => {
    const metrics = summarizeCaseWorkEvents([
      { kind: "projected", metadata: { caseVersion: 7, actionCode: "confirm" } },
      { kind: "claimed", metadata: { queueWaitMs: 100 } },
      { kind: "expired", metadata: { attempts: 1, terminal: false } },
      { kind: "claimed", metadata: { queueWaitMs: 300 } },
      { kind: "completed", metadata: { caseVersion: 7 } },
    ]);
    expect(metrics).toMatchObject({
      projected: 1,
      claimed: 2,
      completed: 1,
      expired: 1,
      averageQueueWaitMs: 200,
      p95QueueWaitMs: 300,
      completionRate: 0.5,
      recoveryRate: 0.5,
    });
    expect(caseWorkTokenHash("secret-token")).not.toContain("secret-token");
  });

  it("rejects non-UUID item ids before touching the database", async () => {
    await expect(
      getCaseWorkItem("not-a-uuid", {
        id: "manager-1",
        role: "manager",
        permissions: ["moderation"],
      }),
    ).rejects.toThrow(new CaseWorkLedgerError("INVALID_ITEM_ID"));
  });
});
