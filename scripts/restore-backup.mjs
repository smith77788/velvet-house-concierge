// Load a backup made by src/server/backup.ts back into Postgres.
//
//   DATABASE_URL=postgres://… BACKUP_PASSWORD=… node scripts/restore-backup.mjs trump-curves-backup-YYYY-MM-DD.vhb
//
// BACKUP_PASSWORD is the same password the server encrypted the copy with.
// Start the app once against the empty database first, so it creates the
// tables, then run this. Rows that already exist (same primary key) are
// skipped, so running it twice is harmless. Nothing is deleted. Id sequences
// are moved past the restored rows, so the app can keep adding new ones.
import { readFileSync } from "node:fs";
import crypto from "node:crypto";
import { gunzipSync } from "node:zlib";
import postgres from "postgres";

const file = process.argv[2];
const url = process.env.DATABASE_URL;
if (!file || !url) {
  console.error(
    "Usage: DATABASE_URL=… BACKUP_PASSWORD=… node scripts/restore-backup.mjs <backup.vhb>",
  );
  process.exit(1);
}

// Same format as src/server/backup-crypto.ts: "VHB1" | salt | iv | tag | data.
function decrypt(buf, password) {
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

let raw = readFileSync(file);
if (raw.subarray(0, 4).toString() === "VHB1") {
  const password = process.env.BACKUP_PASSWORD?.trim();
  if (!password) {
    console.error(
      "The backup is encrypted: set BACKUP_PASSWORD to the password used on the server.",
    );
    process.exit(1);
  }
  try {
    raw = decrypt(raw, password);
  } catch {
    console.error("Wrong BACKUP_PASSWORD (or the file is damaged).");
    process.exit(1);
  }
}
const isGzip = raw[0] === 0x1f && raw[1] === 0x8b;
const backup = JSON.parse((isGzip ? gunzipSync(raw) : raw).toString("utf8"));
// Keep the older names for backwards-compatible restore of existing files.
if (
  backup.format !== "trump-curves-backup" &&
  backup.format !== "rasputin-backup" &&
  backup.format !== "velvet-house-backup"
) {
  console.error("This file is not a Trump Curves backup.");
  process.exit(1);
}

const sql = postgres(url, {
  max: 1,
  ssl: /proxy\.rlwy\.net|\.railway\.app|sslmode=require/.test(url) ? "require" : undefined,
});

try {
  await sql.begin(async (tx) => {
    for (const { name, rows } of backup.tables) {
      if (name === "backup_log" || rows.length === 0) continue;
      const [{ exists }] = await tx`SELECT to_regclass(${"public." + name}) IS NOT NULL AS exists`;
      if (!exists) {
        console.warn(`skip ${name}: no such table (start the app once to create it)`);
        continue;
      }
      // Only columns the table has now: a column dropped since the backup was
      // made must not abort the whole restore.
      const cols = await tx`
        SELECT column_name AS name,
               pg_get_serial_sequence(${"public." + name}, column_name) AS seq
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${name}`;
      const have = new Set(cols.map((c) => c.name));
      const keep = Object.keys(rows[0]).filter((c) => have.has(c));
      const dropped = Object.keys(rows[0]).filter((c) => !have.has(c));
      if (dropped.length) console.warn(`${name}: no column ${dropped.join(", ")} — skipped`);
      let added = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const chunk = rows.slice(i, i + 500);
        const res = await tx`INSERT INTO ${tx(name)} ${tx(chunk, keep)} ON CONFLICT DO NOTHING`;
        added += res.count;
      }
      // Restored rows carry their ids: move id sequences (BIGSERIAL) past them,
      // or the next insert would collide with a restored row.
      for (const { name: col, seq } of cols) {
        if (!seq) continue;
        await tx`
          SELECT setval(${seq}::regclass, GREATEST(max_id, 1), max_id IS NOT NULL)
          FROM (SELECT max(${tx(col)}) AS max_id FROM ${tx(name)}) m`;
      }
      console.log(`${name}: ${added} of ${rows.length} rows restored`);
    }
  });
  console.log(`Done. Backup from ${backup.createdAt}.`);
} finally {
  await sql.end();
}
