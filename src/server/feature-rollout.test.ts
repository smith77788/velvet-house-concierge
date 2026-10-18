import { describe, expect, it } from "vitest";
import {
  createFeatureRolloutRegistry,
  evaluateFeatureRollout,
  type FeatureRolloutDefinition,
  validateFeatureRolloutDefinition,
} from "./feature-rollout";

const now = new Date("2026-10-17T12:00:00.000Z");

const base: FeatureRolloutDefinition = {
  key: "concierge.summary.v1",
  owner: "concierge-platform",
  default: true,
  audience: { kind: "all" },
  expiresAt: "2026-12-01T00:00:00.000Z",
  metricsKey: "concierge_summary_exposure",
  killSwitch: false,
};

const context = { now, subjectId: "user-42", roles: ["member"] as const };

describe("feature rollout contract", () => {
  it("requires owner, default, audience, expiry, metrics key, and kill switch", () => {
    expect(() => validateFeatureRolloutDefinition(base)).not.toThrow();
    expect(() => validateFeatureRolloutDefinition({ ...base, owner: " " })).toThrow();
    expect(() => validateFeatureRolloutDefinition({ ...base, default: "yes" })).toThrow();
    expect(() => validateFeatureRolloutDefinition({ ...base, expiresAt: "never" })).toThrow();
    expect(() => validateFeatureRolloutDefinition({ ...base, metricsKey: " " })).toThrow();
    expect(() => validateFeatureRolloutDefinition({ ...base, killSwitch: "off" })).toThrow();
  });

  it("enables only an on-default definition whose audience matches", () => {
    expect(evaluateFeatureRollout(base, context)).toMatchObject({
      enabled: true,
      reason: "enabled",
      metricsKey: "concierge_summary_exposure",
    });
    expect(evaluateFeatureRollout({ ...base, default: false }, context)).toMatchObject({
      enabled: false,
      reason: "default_off",
    });
  });

  it("matches user and role audiences and fails closed without identity", () => {
    expect(
      evaluateFeatureRollout(
        { ...base, audience: { kind: "users", userIds: ["user-42"] } },
        context,
      ).enabled,
    ).toBe(true);
    expect(
      evaluateFeatureRollout({ ...base, audience: { kind: "users", userIds: ["user-7"] } }, context)
        .reason,
    ).toBe("audience_mismatch");
    expect(
      evaluateFeatureRollout(
        { ...base, audience: { kind: "roles", roles: ["operator"] } },
        context,
      ),
    ).toMatchObject({ enabled: false, reason: "audience_mismatch" });
    expect(
      evaluateFeatureRollout(
        { ...base, audience: { kind: "users", userIds: ["user-42"] } },
        { now },
      ).enabled,
    ).toBe(false);
  });

  it("assigns percentage audiences deterministically", () => {
    const definition = { ...base, audience: { kind: "percentage", percent: 50 } } as const;
    const first = evaluateFeatureRollout(definition, context);
    const second = evaluateFeatureRollout(definition, { ...context });
    expect(second).toEqual(first);
    expect(
      evaluateFeatureRollout(
        { ...definition, audience: { kind: "percentage", percent: 0 } },
        context,
      ),
    ).toMatchObject({
      enabled: false,
      reason: "audience_mismatch",
    });
    expect(
      evaluateFeatureRollout(
        { ...definition, audience: { kind: "percentage", percent: 100 } },
        { now },
      ),
    ).toMatchObject({
      enabled: false,
      reason: "audience_mismatch",
    });
  });

  it("fails closed at expiry and when the explicit kill switch is on", () => {
    expect(
      evaluateFeatureRollout({ ...base, expiresAt: "2026-10-17T12:00:00.000Z" }, context).reason,
    ).toBe("expired");
    expect(evaluateFeatureRollout({ ...base, killSwitch: true }, context)).toMatchObject({
      enabled: false,
      reason: "killed",
    });
    expect(
      evaluateFeatureRollout(
        { ...base, killSwitch: true, expiresAt: "2020-01-01T00:00:00.000Z" },
        context,
      ).reason,
    ).toBe("killed");
  });

  it("fails closed for invalid definitions, invalid clocks, and unknown keys", () => {
    expect(evaluateFeatureRollout({ ...base, key: "Bad Key" }, context)).toMatchObject({
      enabled: false,
      reason: "invalid_definition",
    });
    expect(evaluateFeatureRollout(base, { now: new Date("invalid") })).toMatchObject({
      enabled: false,
      reason: "invalid_context",
    });
    const registry = createFeatureRolloutRegistry([base]);
    expect(registry.evaluate("missing", context)).toMatchObject({
      enabled: false,
      reason: "unknown_flag",
      metricsKey: null,
    });
  });

  it("keeps registered definitions isolated from caller mutation", () => {
    const audience = { kind: "users", userIds: ["user-42"] } as const;
    const registry = createFeatureRolloutRegistry([{ ...base, audience }]);
    const copy = registry.get(base.key);
    if (!copy || copy.audience.kind !== "users") throw new Error("missing rollout");
    (copy.audience.userIds as string[])[0] = "user-7";
    expect(registry.evaluate(base.key, context).enabled).toBe(true);
  });
});
