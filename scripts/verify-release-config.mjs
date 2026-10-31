import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const REQUIRED_START_COMMAND = "node scripts/cluster.mjs";
const REQUIRED_DOCKERFILE = "Dockerfile";
const REQUIRED_HEALTHCHECK_PATH = "/readyz";

function fail(message) {
  throw new Error(`railway.json: ${message}`);
}

export function assertRailwayReleaseConfig(config) {
  if (!config || typeof config !== "object") {
    fail("expected a JSON object");
  }

  if (config.build?.builder !== "DOCKERFILE") {
    fail('build.builder must be "DOCKERFILE"');
  }
  if (config.build?.dockerfilePath !== REQUIRED_DOCKERFILE) {
    fail(`build.dockerfilePath must be "${REQUIRED_DOCKERFILE}"`);
  }

  const deploy = config.deploy;
  if (!deploy || typeof deploy !== "object") {
    fail("deploy must be configured");
  }
  if (deploy.startCommand !== REQUIRED_START_COMMAND) {
    fail(`deploy.startCommand must be "${REQUIRED_START_COMMAND}"`);
  }
  if (deploy.healthcheckPath !== REQUIRED_HEALTHCHECK_PATH) {
    fail(`deploy.healthcheckPath must be "${REQUIRED_HEALTHCHECK_PATH}"`);
  }
  if (!Number.isInteger(deploy.healthcheckTimeout) || deploy.healthcheckTimeout <= 0) {
    fail("deploy.healthcheckTimeout must be a positive integer");
  }
  if (deploy.restartPolicyType !== "ON_FAILURE") {
    fail('deploy.restartPolicyType must be "ON_FAILURE"');
  }
  if (!Number.isInteger(deploy.restartPolicyMaxRetries) || deploy.restartPolicyMaxRetries < 0) {
    fail("deploy.restartPolicyMaxRetries must be a non-negative integer");
  }

  // Photos live on a Railway volume, which mounts on one replica only, and one
  // bot token allows one poller. More capacity comes from WEB_CONCURRENCY
  // (several server processes in the one replica, scripts/cluster.mjs).
  if (deploy.numReplicas !== undefined && deploy.numReplicas !== 1) {
    fail("deploy.numReplicas must be 1 (volume + one bot poller); scale with WEB_CONCURRENCY");
  }

  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const configPath = new URL("../railway.json", import.meta.url);
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  assertRailwayReleaseConfig(config);
  console.log("Railway release config verified");
}
