import { describe, expect, it } from "vitest";
import { buildCaseTruthSnapshot, type CaseTruthInput } from "./case-truth";
import {
  deriveStateWorkKernel,
  projectStateWorkKernel,
  StateDerivedWorkKernelError,
  type StateDerivedWorkInput,
  validateStateWorkAction,
} from "./state-derived-work-kernel";

const baseTruth = (overrides: Partial<CaseTruthInput> = {}): CaseTruthInput => ({
  caseId: "kernel-case-1",
  version: 7,
  evaluatedAt: "2026-10-17T10:00:00.000Z",
  state: "payment",
  profile: { id: "profile-1", name: "redacted" },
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
  ...overrides,
});

const input = (overrides: Partial<StateDerivedWorkInput> = {}): StateDerivedWorkInput => ({
  snapshot: buildCaseTruthSnapshot(baseTruth()),
  disclosure: "current",
  quote: "bound",
  serviceContract: "current",
  payment: "verified",
  contradiction: "none",
  ...overrides,
});

describe("state-derived work kernel", () => {
  it("derives confirm only when quote, payment and service contract are current", () => {
    const plan = deriveStateWorkKernel(input());
    expect(plan.primary).toMatchObject({
      code: "confirm",
      status: "available",
      owner: "manager",
      requiredPermission: "moderation",
      caseVersion: 7,
    });
    expect(plan.primary.actionToken).toMatch(/^wk_[a-f0-9]{48}$/);
  });

  it("fails closed when payment is not verified", () => {
    const plan = deriveStateWorkKernel(input({ payment: "pending" }));
    expect(plan.primary).toMatchObject({ code: "pay", status: "available" });
    expect(plan.primary.reasonCodes).toContain("payment:pending");
  });

  it("never offers payment when the quote is missing or expired", () => {
    for (const quote of ["missing", "expired"] as const) {
      const plan = deriveStateWorkKernel(input({ quote, payment: "pending" }));
      expect(plan.primary).toMatchObject({ code: "contact_manager", status: "available" });
      expect(plan.primary.reasonCodes).toContain(`quote:${quote}`);
    }
  });

  it("routes trust and consent blockers to a purpose-bound disclosure review", () => {
    const snapshot = buildCaseTruthSnapshot(
      baseTruth({
        signals: [
          {
            key: "trust",
            status: "missing",
            source: "test",
            observedAt: "2026-10-17T10:00:00.000Z",
            validUntil: null,
          },
          {
            key: "consent",
            status: "verified",
            source: "test",
            observedAt: "2026-10-17T09:00:00.000Z",
            validUntil: null,
          },
        ],
      }),
    );
    const plan = deriveStateWorkKernel(input({ snapshot, disclosure: "missing" }));
    expect(plan.primary).toMatchObject({ code: "request_disclosure", owner: "manager" });
    expect(plan.primary.actionToken).not.toBeNull();
  });

  it("keeps blocked case truth from reaching confirm", () => {
    const snapshot = buildCaseTruthSnapshot(baseTruth({ planner: "conflict" }));
    const plan = deriveStateWorkKernel(input({ snapshot }));
    expect(plan.primary).toMatchObject({ code: "show_options", status: "available" });
    expect(["pay", "confirm"]).not.toContain(plan.primary.code);
  });

  it("routes an open contradiction to review before any payment or confirmation", () => {
    const plan = deriveStateWorkKernel(input({ contradiction: "open" }));
    expect(plan.primary).toMatchObject({
      code: "review_contradiction",
      status: "available",
      requiredPermission: "moderation",
    });
    expect(plan.primary.reasonCodes).toContain("contradiction:open");
  });

  it("projects identical decision semantics to Mini App, manager and bot", () => {
    const plan = deriveStateWorkKernel(input());
    const projections = (["mini_app", "manager", "bot"] as const).map((surface) =>
      projectStateWorkKernel(plan, surface),
    );
    const decisionShape = projections.map(({ surface, copy, ...decision }) => decision);
    expect(decisionShape[0]).toEqual(decisionShape[1]);
    expect(decisionShape[1]).toEqual(decisionShape[2]);
    expect(new Set(projections.map((item) => item.copy.title)).size).toBeGreaterThan(1);
  });

  it("validates the token and version before an executor can proceed", () => {
    const plan = deriveStateWorkKernel(input());
    const valid = validateStateWorkAction(
      plan,
      {
        actionCode: "confirm",
        actionToken: plan.primary.actionToken!,
        expectedCaseVersion: 7,
      },
      new Date("2026-10-17T10:01:00.000Z"),
    );
    expect(valid).toMatchObject({ ok: true, action: { code: "confirm" } });
    expect(
      validateStateWorkAction(plan, {
        actionCode: "confirm",
        actionToken: plan.primary.actionToken!,
        expectedCaseVersion: 6,
      }),
    ).toEqual({ ok: false, reason: "STALE_CASE" });
    expect(
      validateStateWorkAction(plan, {
        actionCode: "confirm",
        actionToken: "wk_invalid",
        expectedCaseVersion: 7,
      }),
    ).toEqual({ ok: false, reason: "TOKEN_MISMATCH" });
  });

  it("rejects expired and hidden actions", () => {
    const plan = deriveStateWorkKernel(
      input({ snapshot: buildCaseTruthSnapshot(baseTruth({ state: "completed" })) }),
    );
    expect(
      validateStateWorkAction(plan, {
        actionCode: "no_action",
        actionToken: "",
        expectedCaseVersion: 7,
      }),
    ).toEqual({ ok: false, reason: "ACTION_BLOCKED" });
    const payable = deriveStateWorkKernel(input({ payment: "pending" }));
    expect(
      validateStateWorkAction(
        payable,
        {
          actionCode: "pay",
          actionToken: payable.primary.actionToken!,
          expectedCaseVersion: 7,
        },
        new Date("2026-10-17T10:06:00.000Z"),
      ),
    ).toEqual({ ok: false, reason: "EXPIRED" });
  });

  it("changes the token when the case version changes and never uses source fields", () => {
    const first = deriveStateWorkKernel(input());
    const second = deriveStateWorkKernel(
      input({ snapshot: buildCaseTruthSnapshot(baseTruth({ version: 8 })) }),
    );
    expect(second.primary.actionToken).not.toBe(first.primary.actionToken);
    expect(JSON.stringify(first)).not.toMatch(/source|profile|redacted/i);
  });

  it("returns a hidden no-action state for terminal cases", () => {
    const plan = deriveStateWorkKernel(
      input({ snapshot: buildCaseTruthSnapshot(baseTruth({ state: "completed" })) }),
    );
    expect(plan.primary).toMatchObject({ code: "no_action", status: "hidden", actionToken: null });
  });

  it("rejects malformed policy inputs instead of manufacturing an expiry", () => {
    expect(() => deriveStateWorkKernel(input({ actionTtlMs: 16 * 60 * 1_000 }))).toThrow(
      new StateDerivedWorkKernelError("ACTION_TTL_INVALID"),
    );
    expect(() =>
      deriveStateWorkKernel({ ...input(), snapshot: { ...input().snapshot, version: 0 } }),
    ).toThrow("CASE_VERSION_INVALID");
    expect(() => deriveStateWorkKernel(input({ payment: "unknown" as never }))).toThrow(
      "WORKFLOW_STATE_INVALID",
    );
  });

  it("fails closed when the case-truth decision disagrees with its blockers", () => {
    expect(() =>
      deriveStateWorkKernel(
        input({
          snapshot: { ...input().snapshot, decision: "blocked", blockers: [] },
        }),
      ),
    ).toThrow(new StateDerivedWorkKernelError("CASE_TRUTH_INVALID"));
    expect(() =>
      deriveStateWorkKernel(
        input({
          snapshot: {
            ...input().snapshot,
            decision: "needs_review",
            blockers: [{ code: "hold_required", severity: "blocked" }],
          },
        }),
      ),
    ).toThrow(new StateDerivedWorkKernelError("CASE_TRUTH_INVALID"));
  });
});
