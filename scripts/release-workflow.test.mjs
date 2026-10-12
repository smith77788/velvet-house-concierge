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

describe("release workflow dependency installation", () => {
  it("keeps preview installs lockfile-reproducible", () => {
    const source = readWorkflow(".github/workflows/preview.yml");
    assert.match(source, /run: bun install --frozen-lockfile/);
    assert.doesNotMatch(source, /bun install --frozen-lockfile \|\| bun install/);
  });
});
