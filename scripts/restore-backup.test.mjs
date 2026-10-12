import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import test from "node:test";

const script = fileURLToPath(new URL("./restore-backup.mjs", import.meta.url));

function run(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

test("restore requires an explicit mode when flags conflict", async () => {
  const result = await run(["--apply", "--dry-run", "backup.vhb"], {
    DATABASE_URL: "postgres://invalid",
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /--apply is required to write rows/);
});

test("restore rejects a future version before opening the database", async () => {
  const dir = await mkdtemp(join(tmpdir(), "restore-backup-"));
  const file = join(dir, "future.json");
  try {
    await writeFile(
      file,
      JSON.stringify({
        format: "trump-curves-backup",
        version: 99,
        createdAt: "2026-10-11T00:00:00.000Z",
        tables: [],
      }),
    );
    const result = await run(["--dry-run", file], { DATABASE_URL: "postgres://invalid" });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /unsupported backup version 99/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("restore reports damaged encrypted input without leaking secrets", async () => {
  const dir = await mkdtemp(join(tmpdir(), "restore-backup-"));
  const file = join(dir, "damaged.vhb");
  try {
    await writeFile(file, Buffer.from("VHB1"));
    const result = await run(["--dry-run", file], {
      DATABASE_URL: "postgres://invalid",
      BACKUP_PASSWORD: "correct horse battery",
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /wrong BACKUP_PASSWORD or damaged encrypted backup/);
    assert.doesNotMatch(
      `${result.stdout}\n${result.stderr}`,
      /correct horse battery|postgres:\/\/invalid/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
