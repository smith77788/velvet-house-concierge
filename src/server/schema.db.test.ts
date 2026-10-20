import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import postgres from "postgres";

// Boot-time migrations and the backup → restore round trip, on two scratch
// databases of their own (created next to TEST_DATABASE_URL's database and
// dropped afterwards), so other DB tests are not disturbed.
const url = process.env.TEST_DATABASE_URL;

const TABLES = [
  "profiles",
  "photos",
  "settings",
  "leads",
  "clients",
  "client_events",
  "client_notes",
  "client_messages",
  "client_tasks",
  "message_relay",
  "crm_audit",
  "partners",
  "listing_payments",
  "profile_reports",
  "club_access",
  "club_payments",
  "profile_busy_days",
  "profile_audit_events",
  "events",
  "lead_status_log",
  "lead_reminders",
  "reviews",
  "loyalty_members",
];

describe.skipIf(!url)("schema and restore on Postgres", () => {
  const base = new URL(url ?? "postgres://x/x");
  const name = `${base.pathname.slice(1)}_schema_${process.pid}`;
  const dbUrl = (suffix: string) => {
    const u = new URL(base);
    u.pathname = `/${name}_${suffix}`;
    return u.toString();
  };
  const admin = postgres(url ?? "", { max: 1, onnotice: () => {} });
  const dir = mkdtempSync(path.join(os.tmpdir(), "vhc-restore-"));

  /** Fresh copies of the server modules bound to `target`. */
  async function modulesFor(target: string) {
    const prev = (await import("./db")).closeDb;
    await prev();
    vi.resetModules();
    process.env.DATABASE_URL = target;
    return {
      db: await import("./db"),
      schema: await import("./schema"),
      crm: await import("./crm"),
      backup: await import("./backup"),
      crypto: await import("./backup-crypto"),
    };
  }

  beforeAll(async () => {
    for (const s of ["src", "dst"]) {
      await admin.unsafe(`DROP DATABASE IF EXISTS "${name}_${s}" WITH (FORCE)`);
      await admin.unsafe(`CREATE DATABASE "${name}_${s}"`);
    }
  }, 30_000);

  afterAll(async () => {
    await (await import("./db")).closeDb();
    for (const s of ["src", "dst"])
      await admin.unsafe(`DROP DATABASE IF EXISTS "${name}_${s}" WITH (FORCE)`);
    await admin.end();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it("upgrades a database made by the first version and is idempotent", async () => {
    const { db, schema } = await modulesFor(dbUrl("src"));
    const s = db.sql();
    // The original tables, before any column was added.
    await s`CREATE TABLE profiles (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL,
      age INT NOT NULL DEFAULT 18, city_slug TEXT NOT NULL DEFAULT '', languages TEXT[] NOT NULL DEFAULT '{}',
      interests TEXT[] NOT NULL DEFAULT '{}', short_intro TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '',
      height_cm INT, availability TEXT NOT NULL DEFAULT 'available', travel_available BOOLEAN NOT NULL DEFAULT true,
      featured BOOLEAN NOT NULL DEFAULT false, status TEXT NOT NULL DEFAULT 'published', source_message_id BIGINT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
    await s`INSERT INTO profiles (name) VALUES ('Старая')`;
    await schema.ensureAllSchemas();
    await schema.ensureAllSchemas();
    for (const t of TABLES) {
      const [row] = await s<
        { ok: boolean }[]
      >`SELECT to_regclass(${"public." + t}) IS NOT NULL AS ok`;
      expect(row.ok, t).toBe(true);
    }
    const [old] = await s<{ private: boolean }[]>`SELECT private FROM profiles`;
    expect(old.private).toBe(false);
  }, 30_000);

  it("restores a backup into a fresh database, ids keep growing after it", async () => {
    let m = await modulesFor(dbUrl("src"));
    const client = await m.crm.upsertTelegramClient({ id: 77, username: "restore_me" }, "test");
    await m.crm.addEvent(client, "note", "первое");
    await m.crm.addEvent(client, "note", "второе");
    const backup = await m.backup.createBackup();
    const names = backup.tables.map((t) => t.name);
    expect(names).toContain("events");
    expect(names).not.toContain("app_rate_limits");
    const slim = await m.backup.createBackup(m.backup.DROPPABLE_WHEN_LARGE);
    expect(slim.tables.map((t) => t.name)).not.toContain("events");
    expect(slim.tables.map((t) => t.name)).toContain("leads");
    const file = path.join(dir, "b.vhb");
    writeFileSync(
      file,
      m.crypto.encryptBackup(gzipSync(JSON.stringify(backup)), "correct horse battery"),
    );

    // "Start the app once against the empty database", then restore.
    m = await modulesFor(dbUrl("dst"));
    await m.schema.ensureAllSchemas();
    await m.db.closeDb();
    await promisify(execFile)(process.execPath, ["scripts/restore-backup.mjs", "--apply", file], {
      env: {
        ...process.env,
        DATABASE_URL: dbUrl("dst"),
        BACKUP_PASSWORD: "correct horse battery",
      },
    });

    m = await modulesFor(dbUrl("dst"));
    const s = m.db.sql();
    const [{ n }] = await s<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM profiles`;
    expect(n).toBe(1);
    // A new history row must not collide with the restored ids.
    await m.crm.addEvent(client, "note", "после восстановления");
    const rows = await s<{ summary: string }[]>`
      SELECT summary FROM client_events WHERE client_id = ${client} ORDER BY id`;
    expect(rows.map((r) => r.summary)).toContain("после восстановления");
    expect(rows.length).toBeGreaterThanOrEqual(3);
  }, 60_000);
});
