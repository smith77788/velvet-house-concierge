import { describe, expect, it } from "vitest";
import { buildCaseActionPlan } from "./case-actions";
import type { CaseTruthInput } from "./case-truth";
import { buildCaseTruthSnapshot } from "./case-truth";

const input = (overrides: Partial<CaseTruthInput> = {}): CaseTruthInput => ({
  caseId: "case-actions-1",
  version: 3,
  evaluatedAt: "2026-10-17T10:00:00.000Z",
  state: "matching",
  profile: { id: "profile-1", name: "A" },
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
  payment: "not_required",
  activeHold: false,
  commitmentValidUntil: null,
  ...overrides,
});

describe("case action plan", () => {
  it("prioritizes the first blocking invariant over the room state", () => {
    const snapshot = buildCaseTruthSnapshot(
      input({
        signals: [
          input().signals[0],
          {
            key: "consent",
            status: "missing",
            source: "test",
            observedAt: input().evaluatedAt,
            validUntil: null,
          },
          input().signals[2],
        ],
      }),
    );
    const plan = buildCaseActionPlan(snapshot);
    expect(plan.primary).toMatchObject({ code: "review_consent", blocker: "consent_review" });
    expect(plan.decision).toBe("needs_review");
  });

  it("derives a next action when the case is ready", () => {
    const plan = buildCaseActionPlan(buildCaseTruthSnapshot(input()));
    expect(plan).toMatchObject({ decision: "ready", primary: { code: "check_availability" } });
  });

  it("does not invent an action for terminal states", () => {
    const snapshot = buildCaseTruthSnapshot(input({ state: "completed" }));
    const plan = buildCaseActionPlan(snapshot);
    expect(plan.primary).toMatchObject({ code: "no_action", severity: "done" });
  });
});
