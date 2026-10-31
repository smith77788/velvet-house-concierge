import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertRailwayReleaseConfig } from "./verify-release-config.mjs";

const validConfig = {
  build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
  deploy: {
    startCommand: "node scripts/cluster.mjs",
    healthcheckPath: "/readyz",
    healthcheckTimeout: 120,
    restartPolicyType: "ON_FAILURE",
    restartPolicyMaxRetries: 5,
  },
};

describe("Railway release config assertions", () => {
  it("accepts the production build and healthcheck contract", () => {
    assert.equal(assertRailwayReleaseConfig(validConfig), true);
  });

  it("rejects a start command that cannot serve the built artifact", () => {
    assert.throws(
      () =>
        assertRailwayReleaseConfig({
          ...validConfig,
          deploy: { ...validConfig.deploy, startCommand: "npm start" },
        }),
      /startCommand/,
    );
  });

  it("rejects more than one replica", () => {
    assert.throws(
      () =>
        assertRailwayReleaseConfig({
          ...validConfig,
          deploy: { ...validConfig.deploy, numReplicas: 2 },
        }),
      /numReplicas/,
    );
  });

  it("rejects a healthcheck that does not target the public readiness route", () => {
    assert.throws(
      () =>
        assertRailwayReleaseConfig({
          ...validConfig,
          deploy: { ...validConfig.deploy, healthcheckPath: "/healthz" },
        }),
      /healthcheckPath/,
    );
  });

  it("rejects invalid restart and timeout settings", () => {
    assert.throws(
      () =>
        assertRailwayReleaseConfig({
          ...validConfig,
          deploy: { ...validConfig.deploy, healthcheckTimeout: 0 },
        }),
      /healthcheckTimeout/,
    );
    assert.throws(
      () =>
        assertRailwayReleaseConfig({
          ...validConfig,
          deploy: { ...validConfig.deploy, restartPolicyMaxRetries: -1 },
        }),
      /restartPolicyMaxRetries/,
    );
  });
});
