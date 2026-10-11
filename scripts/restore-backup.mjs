// Load a backup made by src/server/backup.ts back into Postgres.
//
//   DATABASE_URL=postgres://… node scripts/restore-backup.mjs velvet-house-backup-YYYY-MM-DD.json.gz
//
// Start the app once against the empty database first, so it creates the
// tables, then run this. Rows that already exist (same primary key) are
// skipped, so running it twice is harmless. Nothing is deleted.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import postgres from "postgres";

const file = process.argv[2];
const url = process.env.DATABASE_URL;
if (!file || !url) {
  console.error("Usage: DATABASE_URL=… node scripts/restore-backup.mjs <backup.json.gz>");
  process.exit(1);
}

const raw = readFileSync(file);
const backup = JSON.parse((file.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8"));
if (backup.format !== "velvet-house-backup") {
  console.error("This file is not a Velvet House backup.");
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
      let added = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const chunk = rows.slice(i, i + 500);
        const res = await tx`INSERT INTO ${tx(name)} ${tx(chunk)} ON CONFLICT DO NOTHING`;
        added += res.count;
      }
      console.log(`${name}: ${added} of ${rows.length} rows restored`);
    }
  });
  console.log(`Done. Backup from ${backup.createdAt}.`);
} finally {
  await sql.end();
}
