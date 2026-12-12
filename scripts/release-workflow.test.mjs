import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const workflows = [
  [".github/workflows/ci.yml", "Visual/layout smoke matrix", "healthz"],
  [".github/workflows/preview.yml", "Screenshots", ""],
];

function readWorkflow(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

function assertServerLifecycle(source, visualStep, healthPath, path) {
  assert.match(source, /server_pid_file="\$RUNNER_TEMP\/vhc-server\.pid"/, path);
  assert.match(source, /printf '%s' "\$server_pid" > "\$server_pid_file"/, path);
  assert.match(source, /name: Stop (?:smoke|preview) server/, path);
  assert.match(
    source,
    /kill "\$\(cat "\$RUNNER_TEMP\/vhc-server\.pid"\)" 2>\/dev\/null \|\| true/,
    path,
  );
  assert.doesNotMatch(source, /trap 'kill "\$server_pid"/, path);
  assert.match(
    source,
    new RegExp(
      `curl --fail --silent --show-error --max-time 5 http://localhost:4173/${healthPath}`,
    ),
    path,
  );

  const visualIndex = source.indexOf(`name: ${visualStep}`);
  const stopIndex = source.indexOf("name: Stop ");
  assert.ok(visualIndex >= 0, `${path}: visual smoke step is missing`);
  assert.ok(stopIndex > visualIndex, `${path}: server must stop after visual smoke`);
}

describe("release workflow server lifecycle", () => {
  for (const [path, visualStep, healthPath] of workflows) {
    it(`keeps the server alive for ${path}`, () => {
      assertServerLifecycle(readWorkflow(path), visualStep, healthPath, path);
    });
  }
});

describe("release workflow static entrypoint guard", () => {
  for (const path of [".github/workflows/ci.yml", ".github/workflows/preview.yml"]) {
    it(`rejects a legacy root index.html in ${path}`, () => {
      const source = readWorkflow(path);
      assert.match(source, /name: Guard against legacy static entrypoint/);
      assert.match(source, /if \[ -e index\.html \]/);
      assert.match(source, /Root index\.html is forbidden/);
    });
  }
});

describe("release workflow dependency installation", () => {
  it("keeps preview installs lockfile-reproducible", () => {
    const source = readWorkflow(".github/workflows/preview.yml");
    assert.match(source, /run: bun install --frozen-lockfile/);
    assert.doesNotMatch(source, /bun install --frozen-lockfile \|\| bun install/);
  });
});

describe("preview release smoke coverage", () => {
  it("runs the HTTP smoke contract before screenshots", () => {
    const source = readWorkflow(".github/workflows/preview.yml");
    const smokeIndex = source.indexOf("node scripts/smoke.mjs http://localhost:4173");
    const screenshotsIndex = source.indexOf("name: Screenshots");
    assert.ok(smokeIndex >= 0, "preview must run the HTTP smoke contract");
    assert.ok(smokeIndex < screenshotsIndex, "HTTP smoke must pass before screenshots");
  });

  it("isolates preview runs by ref and publishes CI artifacts without repository writes", () => {
    const source = readWorkflow(".github/workflows/preview.yml");
    assert.match(source, /concurrency:\s+group: preview-\$\{\{ github\.ref \}\}\s+cancel-in-progress: true/);
    assert.match(source, /permissions:\s+contents: read\s+jobs:/);
    assert.match(source, /uses: actions\/checkout@v4\s+with:\s+persist-credentials: false/);
    assert.doesNotMatch(source, /git\s+push|secrets\.GITHUB_TOKEN|contents:\s*write/);
    assert.match(source, /if: always\(\)\s+uses: actions\/upload-artifact@v4\s+with:\s+name: screenshots\s+path: shots\//);
    const diagnosticsIndex = source.indexOf("name: Collect preview diagnostics");
    const artifactIndex = source.indexOf("uses: actions/upload-artifact@v4");
    assert.ok(diagnosticsIndex >= 0 && artifactIndex > diagnosticsIndex);
    assert.match(source, /cp server\.log shots\/server\.log/);
  });
});

describe("production readiness smoke coverage", () => {
  it("checks Railway's /readyz contract against the CI database", () => {
    const source = readWorkflow(".github/workflows/ci.yml");
    const smokeIndex = source.indexOf("name: Smoke test");
    const scriptIndex = source.indexOf("node scripts/smoke.mjs http://localhost:4173");
    assert.ok(smokeIndex >= 0 && smokeIndex < scriptIndex, "CI smoke step is missing");
    assert.match(source, /DATABASE_URL: postgres:\/\/postgres:pg@localhost:5432\/vhc_test/);
    assert.match(source, /SMOKE_CHECK_READYZ: "1"/);
    assert.match(
      source,
      /curl --fail --silent --show-error --max-time 5 http:\/\/localhost:4173\/healthz >\/dev\/null && \\\s*curl --fail --silent --show-error --max-time 5 http:\/\/localhost:4173\/readyz >\/dev\/null/,
      "CI must wait for both liveness and readiness before running smoke checks",
    );
  });
});

describe("release browser dependency installation", () => {
  for (const path of [".github/workflows/ci.yml", ".github/workflows/preview.yml"]) {
    it(`does not run third-party install scripts in ${path}`, () => {
      const source = readWorkflow(path);
      assert.match(
        source,
        /npm i --no-save --ignore-scripts playwright@1\.48\.2/,
        `${path}: Playwright install must ignore package scripts`,
      );
    });
  }
});

describe("Docker build context", () => {
  it("keeps environment files out of the production image context", () => {
    const source = readFileSync(new URL("../.dockerignore", import.meta.url), "utf8");
    assert.match(source, /^\.env$/m);
    assert.match(source, /^\.env\.\*$/m);
    assert.match(source, /^!\.env\.example$/m);
  });
});

describe("CI smoke diagnostics", () => {
  it("uploads logs and screenshots even when smoke fails", () => {
    const source = readWorkflow(".github/workflows/ci.yml");
    const stopIndex = source.indexOf("name: Stop smoke server");
    const artifactIndex = source.indexOf("name: Upload CI smoke artifacts");
    assert.match(source, /uses: actions\/upload-artifact@v4/);
    assert.match(source, /name: ci-smoke-artifacts/);
    assert.match(source, /server\.log\s+shots\//);
    assert.match(source, /retention-days: 7/);
    assert.ok(artifactIndex > stopIndex, "artifacts must upload after server cleanup");
  });
});

describe("visual smoke profile contract", () => {
  it("uses a fresh public UUID from the disposable CI database", () => {
    const ci = readWorkflow(".github/workflows/ci.yml");
    const preview = readWorkflow(".github/workflows/preview.yml");
    const screenshots = readWorkflow("scripts/screenshots.mjs");
    const seed = readWorkflow("scripts/seed-visual-smoke.sql");
    assert.match(ci, /job\.services\.postgres\.id/);
    assert.match(ci, /psql .* -d vhc_test/);
    assert.match(ci, /seed-visual-smoke\.sql[\s\S]*--profile-id="\$profile_id"/);
    assert.match(seed, /INSERT INTO profiles[\s\S]*'published',FALSE[\s\S]*RETURNING id/);
    assert.match(screenshots, /\x60\/profiles\/\$\{profileId\}\x60/);
    assert.match(screenshots, /\x60\/book\/\$\{profileId\}\x60/);
    assert.doesNotMatch(preview, /seed-visual-smoke|--profile-id=/);
    assert.match(screenshots, /\/chats\/00000000-0000-4000-8000-000000000001/);
    assert.doesNotMatch(screenshots, /\/chats\/c1/);
  });
});
