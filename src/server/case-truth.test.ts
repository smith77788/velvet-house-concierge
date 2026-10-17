import { describe, expect, it } from "vitest";
import {
  buildCaseTruthSnapshot,
  isSignalCurrent,
  toClientCaseTruth,
  type CaseTruthInput,
} from "./case-truth";

const at = "2026-10-17T10:00:00.000Z";
const verified = (key: "trust" | "consent" | "availability" | "services") => ({
  key,
  status: "verified" as const,
  source: "manager_review",
  observedAt: at,
  validUntil: "2026-10-18T10:00:00.000Z",
});

const input = (overrides: Partial<CaseTruthInput> = {}): CaseTruthInput => ({
  caseId: "case-1",
  version: 2,
  evaluatedAt: at,
  state: "matching",
  profile: { id: "profile-1", name: "A." },
  signals: [verified("trust"), verified("consent"), verified("availability"), verified("services")],
  planner: "not_requested",
  payment: "not_required",
  activeHold: false,
  commitmentValidUntil: null,
  ...overrides,
});

describe("case truth", () => {
  it("returns a ready snapshot when all required signals are current", () => {
    const result = buildCaseTruthSnapshot(input());
    expect(result.decision).toBe("ready");
    expect(result.blockers).toEqual([]);
  });

  it("expires a verified signal at the snapshot boundary", () => {
    expect(isSignalCurrent({ ...verified("trust"), validUntil: at }, at)).toBe(false);
    expect(isSignalCurrent(verified("trust"), at)).toBe(true);
  });

  it("keeps review and hard blockers distinct", () => {
    const result = buildCaseTruthSnapshot(
      input({
        signals: [verified("trust"), verified("consent"), verified("services")],
        planner: "conflict",
        state: "quote",
      }),
    );
    expect(result.decision).toBe("blocked");
    expect(result.blockers.map((item) => item.code)).toEqual([
      "availability_review",
      "planner_review",
      "hold_required",
    ]);
  });

  it("redacts operational blockers from the client projection", () => {
    const snapshot = buildCaseTruthSnapshot(input({ signals: [] }));
    const client = toClientCaseTruth(snapshot, input().profile);
    expect(client).toEqual({
      caseId: "case-1",
      version: 2,
      evaluatedAt: at,
      state: "matching",
      decision: "needs_review",
      profile: { id: "profile-1", name: "A." },
      nextAction: "reviewing",
    });
    expect(client).not.toHaveProperty("blockers");
    expect(client).not.toHaveProperty("signals");
  });
});
