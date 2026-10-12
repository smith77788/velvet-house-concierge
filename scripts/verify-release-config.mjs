import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const REQUIRED_START_COMMAND = "node dist/server/index.mjs";
const REQUIRED_DOCKERFILE = "Dockerfile";
const REQUIRED_HEALTHCHECK_PATH = "/healthz";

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

  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const configPath = new URL("../railway.json", import.meta.url);
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  assertRailwayReleaseConfig(config);
  console.log("Railway release config verified");
}
