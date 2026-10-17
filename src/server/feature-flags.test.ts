import { describe, expect, it } from "vitest";
import {
  FeatureFlagRegistry,
  evaluateFeatureFlag,
  type FeatureFlagDefinition,
  validateFeatureFlag,
} from "./feature-flags";

const base: FeatureFlagDefinition = {
  key: "smart-graph.v1",
  description: "Staged smart availability graph",
  owner: "release",
  enabled: true,
  killSwitch: false,
  audience: { kind: "all" },
  metricName: "smart_graph_exposure",
  expiresAt: "2030-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("feature flags", () => {
  it("fails closed when disabled, killed, expired, or outside the audience", () => {
    expect(evaluateFeatureFlag({ ...base, enabled: false }).reason).toBe("disabled");
    expect(evaluateFeatureFlag({ ...base, killSwitch: true }).reason).toBe("killed");
    expect(
      evaluateFeatureFlag(
        { ...base, expiresAt: "2020-01-01T00:00:00.000Z" },
        { now: new Date("2026-01-01") },
      ).reason,
    ).toBe("expired");
    expect(
      evaluateFeatureFlag(
        { ...base, audience: { kind: "users", userIds: ["42"] } },
        { subjectId: "7" },
      ).reason,
    ).toBe("audience_mismatch");
  });

  it("matches roles and percentage audiences deterministically", () => {
    expect(
      evaluateFeatureFlag(
        { ...base, audience: { kind: "roles", roles: ["manager"] } },
        { roles: ["manager"] },
      ).enabled,
    ).toBe(true);
    const first = evaluateFeatureFlag(
      { ...base, audience: { kind: "percentage", percent: 25 } },
      { subjectId: "stable-user" },
    );
    const second = evaluateFeatureFlag(
      { ...base, audience: { kind: "percentage", percent: 25 } },
      { subjectId: "stable-user" },
    );
    expect(second).toEqual(first);
  });

  it("requires ownership, metric, expiry, and a valid key", () => {
    expect(() => validateFeatureFlag(base)).not.toThrow();
    expect(() => validateFeatureFlag({ ...base, key: "Bad Key" })).toThrow();
    expect(() => validateFeatureFlag({ ...base, expiresAt: "never" })).toThrow();
  });

  it("records operator mutations and never exposes mutable definitions", () => {
    const registry = new FeatureFlagRegistry([base]);
    registry.setKillSwitch("smart-graph.v1", true, "admin-1", "incident test");
    expect(registry.evaluate("smart-graph.v1").reason).toBe("killed");
    expect(registry.listAudit().at(-1)).toMatchObject({ action: "kill", actor: "admin-1" });
    const copy = registry.get("smart-graph.v1");
    if (!copy) throw new Error("missing flag");
    copy.killSwitch = false;
    expect(registry.evaluate("smart-graph.v1").reason).toBe("killed");
  });

  it("deep-copies list audiences so callers cannot mutate rollout targeting", () => {
    const registry = new FeatureFlagRegistry([
      { ...base, audience: { kind: "users", userIds: ["42"] } },
    ]);
    const listed = registry.list();
    const audience = listed[0]?.audience;
    if (!audience || audience.kind !== "users") throw new Error("missing users audience");
    (audience.userIds as string[]).push("7");
    expect(registry.evaluate("smart-graph.v1", { subjectId: "7" }).reason).toBe(
      "audience_mismatch",
    );
  });
});
