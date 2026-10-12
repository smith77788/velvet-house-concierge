// Restore an encrypted database backup. Default mode is read-only dry-run.
import { readFileSync } from "node:fs";
import crypto from "node:crypto";
import { basename } from "node:path";
import { gunzipSync } from "node:zlib";
import postgres from "postgres";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const dryRun = args.includes("--dry-run") || !apply;
const jsonOutput = args.includes("--json");
const file = args.find((arg) => !arg.startsWith("-"));
const unknown = args.filter(
  (arg) => arg.startsWith("-") && !["--apply", "--dry-run", "--json"].includes(arg),
);
const url = process.env.DATABASE_URL;
if (!file || !url || unknown.length || (apply && args.includes("--dry-run"))) {
  console.error(
    "Usage: DATABASE_URL=… BACKUP_PASSWORD=… node scripts/restore-backup.mjs [--dry-run|--apply] [--json] <backup.vhb>",
  );
  console.error("Default mode is read-only dry-run; --apply is required to write rows.");
  process.exit(1);
}

const FORMATS = new Set(["trump-curves-backup", "rasputin-backup", "velvet-house-backup"]);
const SUPPORTED_VERSION = 1;
function fail(message) {
  console.error(`Restore failed: ${message}`);
  process.exit(1);
}
function validateBackup(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("backup payload must be an object");
  if (!FORMATS.has(value.format)) fail("this file is not a supported Trump Curves backup");
  if (value.version !== SUPPORTED_VERSION)
    fail(`unsupported backup version ${String(value.version)}; use a compatible restore script`);
  if (typeof value.createdAt !== "string" || Number.isNaN(Date.parse(value.createdAt)))
    fail("backup has an invalid creation timestamp");
  if (!Array.isArray(value.tables)) fail("backup tables must be an array");
  const seen = new Set();
  for (const table of value.tables) {
    if (!table || typeof table !== "object" || Array.isArray(table))
      fail("backup contains an invalid table entry");
    if (typeof table.name !== "string" || !/^[a-z_][a-z0-9_]*$/.test(table.name))
      fail("backup contains an invalid table name");
    if (seen.has(table.name)) fail(`backup contains duplicate table ${table.name}`);
    seen.add(table.name);
    if (
      !Array.isArray(table.rows) ||
      table.rows.some((row) => !row || typeof row !== "object" || Array.isArray(row))
    )
      fail(`backup table ${table.name} contains invalid rows`);
  }
}
function decrypt(buf, password) {
  if (buf.length < 48) throw new Error("truncated");
  const salt = buf.subarray(4, 20);
  const key = crypto.scryptSync(password, salt, 32, {
    N: 2 ** 15,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(20, 32));
  decipher.setAuthTag(buf.subarray(32, 48));
  return Buffer.concat([decipher.update(buf.subarray(48)), decipher.final()]);
}

let raw;
try {
  raw = readFileSync(file);
} catch {
  fail("cannot read the backup file");
}
const sourceSha256 = crypto.createHash("sha256").update(raw).digest("hex");
const encrypted = raw.subarray(0, 4).toString() === "VHB1";
if (encrypted) {
  const password = process.env.BACKUP_PASSWORD?.trim();
  if (!password)
    fail("the backup is encrypted; set BACKUP_PASSWORD to the password used on the server");
  try {
    raw = decrypt(raw, password);
  } catch {
    fail("wrong BACKUP_PASSWORD or damaged encrypted backup");
  }
}
const isGzip = raw[0] === 0x1f && raw[1] === 0x8b;
let backup;
try {
  backup = JSON.parse((isGzip ? gunzipSync(raw) : raw).toString("utf8"));
} catch {
  fail("backup payload is not valid gzip/JSON");
}
validateBackup(backup);

const sql = postgres(url, {
  max: 1,
  ssl: /proxy\.rlwy\.net|\.railway\.app|sslmode=require/.test(url) ? "require" : undefined,
});
try {
  const existing = new Set(
    (await sql`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`).map(
      (row) => row.name,
    ),
  );
  const refs = await sql`
    SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent
    FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.contype = 'f' AND n.nspname = 'public'`;
  const missingParents = new Map();
  for (const { child, parent } of refs)
    if (existing.has(child) && !existing.has(parent)) missingParents.set(child, parent);
  const plan = [];
  for (const { name, rows } of backup.tables) {
    if (name === "backup_log") continue;
    if (rows.length === 0) {
      plan.push({ name, rows, keep: [], skip: "no rows in backup" });
      continue;
    }
    if (!existing.has(name)) {
      plan.push({ name, rows, keep: [], skip: "table is missing" });
      continue;
    }
    if (missingParents.has(name)) {
      plan.push({
        name,
        rows,
        keep: [],
        skip: `referenced table ${missingParents.get(name)} is missing`,
      });
      continue;
    }
    const cols = await sql`
      SELECT column_name AS name, pg_get_serial_sequence(${"public." + name}, column_name) AS seq
      FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${name}`;
    const have = new Set(cols.map((col) => col.name));
    const sourceColumns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const keep = sourceColumns.filter((column) => have.has(column));
    const dropped = sourceColumns.filter((column) => !have.has(column));
    plan.push({
      name,
      rows,
      keep,
      dropped,
      cols,
      skip: keep.length ? undefined : "no compatible columns",
    });
  }
  const provenance = {
    source: basename(file),
    sha256: sourceSha256,
    encrypted,
    format: backup.format,
    version: backup.version,
    createdAt: backup.createdAt,
    mode: dryRun ? "dry-run" : "apply",
    tables: plan.map(({ name, rows, keep, dropped, skip }) => ({
      name,
      backupRows: rows.length,
      compatibleColumns: keep,
      droppedColumns: dropped ?? [],
      action: skip ? `skip: ${skip}` : "restore",
    })),
  };
  if (jsonOutput) console.log(JSON.stringify(provenance));
  else {
    console.log(
      `[restore] mode=${provenance.mode} source=${provenance.source} sha256=${provenance.sha256}`,
    );
    console.log(
      `[restore] format=${provenance.format} version=${provenance.version} createdAt=${provenance.createdAt} encrypted=${provenance.encrypted}`,
    );
    for (const table of provenance.tables)
      console.log(`[restore] ${table.name}: ${table.action}; ${table.backupRows} backup row(s)`);
  }
  if (dryRun) {
    if (!jsonOutput)
      console.log(
        "Dry-run complete. No rows were written. Re-run with --apply after reviewing this plan.",
      );
  } else {
    await sql.begin(async (tx) => {
      for (const { name, rows, keep, dropped, skip, cols } of plan) {
        if (skip) {
          console.warn(`skip ${name}: ${skip}`);
          continue;
        }
        if (dropped.length) console.warn(`${name}: no column ${dropped.join(", ")} — skipped`);
        let added = 0;
        for (let i = 0; i < rows.length; i += 500) {
          const values = rows
            .slice(i, i + 500)
            .map((row) => Object.fromEntries(keep.map((column) => [column, row[column] ?? null])));
          const result =
            await tx`INSERT INTO ${tx(name)} ${tx(values, keep)} ON CONFLICT DO NOTHING`;
          added += result.count;
        }
        for (const { name: column, seq } of cols)
          if (seq) {
            await tx`SELECT setval(${seq}::regclass, GREATEST(max_id, 1), max_id IS NOT NULL) FROM (SELECT max(${tx(column)}) AS max_id FROM ${tx(name)}) m`;
          }
        if (!jsonOutput) console.log(`${name}: ${added} of ${rows.length} rows restored`);
      }
    });
    if (!jsonOutput) {
      console.log(
        `Apply complete. Backup from ${backup.createdAt}. Provenance sha256=${sourceSha256}.`,
      );
    }
  }
} catch {
  // Keep SQL fragments and values out of operator output; the backup contains PII.
  fail("database restore failed; check DATABASE_URL, schema readiness, and database logs");
} finally {
  await sql.end();
}
