import { gzipSync } from "node:zlib";
import { dbAvailable, ensureSchema, sql } from "./db";
import { ownerIds } from "./telegram-auth";
import { reportError } from "./alerts";
import { backupPassword, encryptBackup } from "./backup-crypto";

// Daily database backup, sent to the admins in Telegram as a file. Railway's
// Postgres has no backups on the basic plan, so without this a broken volume
// or a wrong DELETE would lose every profile and request for good.
//
// The file is gzipped JSON, encrypted with BACKUP_PASSWORD (see
// backup-crypto.ts): it holds guests' contacts, so it is never sent in the
// clear. Without a password no backup is sent; admins are told once a day to
// set one. Inside: every table of the public schema, parents before
// children, so scripts/restore-backup.mjs can load it back in order. Photos
// live on the upload volume and are not included.
// Disable with BACKUP_TO_TELEGRAM=0.

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;
/** Telegram bots may send files up to 50 MB. */
const MAX_BYTES = 49 * 1024 * 1024;
export const BACKUP_FORMAT = "trump-curves-backup" as const;

export type Backup = {
  format: (typeof BACKUP_FORMATS)[number];
  version: 1;
  createdAt: string;
  tables: { name: string; rows: Record<string, unknown>[] }[];
};

export const SUPPORTED_BACKUP_VERSIONS = [1] as const;
export const BACKUP_FORMATS = [BACKUP_FORMAT, "rasputin-backup", "velvet-house-backup"] as const;

/** Validate the uncompressed backup envelope before it reaches a database. */
export function validateBackup(value: unknown): asserts value is Backup {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("backup payload must be an object");
  }
  const backup = value as Partial<Backup>;
  if (!BACKUP_FORMATS.includes(backup.format as (typeof BACKUP_FORMATS)[number])) {
    throw new Error("unsupported backup format");
  }
  if (!SUPPORTED_BACKUP_VERSIONS.includes(backup.version as 1)) {
    throw new Error(`unsupported backup version: ${String(backup.version)}`);
  }
  if (typeof backup.createdAt !== "string" || Number.isNaN(Date.parse(backup.createdAt))) {
    throw new Error("backup has an invalid createdAt");
  }
  if (!Array.isArray(backup.tables)) throw new Error("backup tables must be an array");
  const seen = new Set<string>();
  for (const table of backup.tables) {
    if (!table || typeof table !== "object" || Array.isArray(table)) {
      throw new Error("backup contains an invalid table entry");
    }
    const { name, rows } = table as { name?: unknown; rows?: unknown };
    if (typeof name !== "string" || !/^[a-z_][a-z0-9_]*$/.test(name)) {
      throw new Error("backup contains an invalid table name");
    }
    if (seen.has(name)) throw new Error(`backup contains duplicate table: ${name}`);
    seen.add(name);
    if (
      !Array.isArray(rows) ||
      rows.some((row) => !row || typeof row !== "object" || Array.isArray(row))
    ) {
      throw new Error(`backup table ${name} contains invalid rows`);
    }
  }
}

/**
 * Order tables so that every table comes after the tables it references
 * (cycles and self-references are ignored; the rest keep their order).
 */
export function orderByDependencies(tables: string[], refs: [string, string][]): string[] {
  const deps = new Map(tables.map((t) => [t, new Set<string>()]));
  for (const [child, parent] of refs) {
    if (child !== parent && deps.has(child) && deps.has(parent)) deps.get(child)!.add(parent);
  }
  const out: string[] = [];
  const visiting = new Set<string>();
  const visit = (t: string) => {
    if (out.includes(t) || visiting.has(t)) return;
    visiting.add(t);
    for (const p of deps.get(t) ?? []) visit(p);
    visiting.delete(t);
    out.push(t);
  };
  [...tables].sort().forEach(visit);
  return out;
}

export async function createBackup(): Promise<Backup> {
  await ensureSchema();
  const s = sql();
  const tables = await s<{ name: string }[]>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
  const refs = await s<{ child: string; parent: string }[]>`
    SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.contype = 'f' AND n.nspname = 'public'`;
  const order = orderByDependencies(
    tables.map((t) => t.name),
    refs.map((r) => [r.child, r.parent]),
  );
  const out: Backup = {
    format: BACKUP_FORMAT,
    version: 1,
    createdAt: new Date().toISOString(),
    tables: [],
  };
  // One snapshot for all tables, so rows that reference each other match.
  await s.begin("isolation level repeatable read read only", async (tx) => {
    // A full-table read may outlast the pool's 30 s per-query limit.
    await tx`SET LOCAL statement_timeout = '10min'`;
    for (const name of order) {
      const rows = await tx<Record<string, unknown>[]>`SELECT * FROM ${tx(name)}`;
      out.tables.push({ name, rows: [...rows] });
    }
  });
  return out;
}

export function backupFileName(day: string): string {
  return `${BACKUP_FORMAT}-${day}.vhb`;
}

async function sendToAdmins(file: Buffer, fileName: string, caption: string): Promise<void> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) return;
  for (const chatId of ownerIds()) {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", caption);
    form.append("document", new Blob([new Uint8Array(file)]), fileName);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`sendDocument to ${chatId} failed: HTTP ${res.status}`);
  }
}

/** Make a backup now and send it to the admins. */
export async function runBackup(): Promise<void> {
  const backup = await createBackup();
  const password = backupPassword();
  if (!password) throw new Error("BACKUP_PASSWORD is not set");
  const file = encryptBackup(gzipSync(JSON.stringify(backup)), password);
  const day = backup.createdAt.slice(0, 10);
  const counts = backup.tables.map((t) => `${t.name}: ${t.rows.length}`).join(", ");
  if (file.length > MAX_BYTES) {
    throw new Error(`backup is ${Math.round(file.length / 1048576)} MB, over Telegram's limit`);
  }
  await sendToAdmins(
    file,
    backupFileName(day),
    `Резервная копия базы за ${day} (зашифрована паролем BACKUP_PASSWORD). Сохраните файл. Записей — ${counts}.`,
  );
  await sql()`
    INSERT INTO backup_log (created_at, bytes) VALUES (now(), ${file.length})`;
  console.log(`[backup] sent ${file.length} bytes to ${ownerIds().length} owner(s)`);
}

async function lastBackupAt(): Promise<number> {
  const s = sql();
  await s`
    CREATE TABLE IF NOT EXISTS backup_log (
      id BIGSERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      bytes BIGINT NOT NULL DEFAULT 0
    )`;
  const [row] = await s<{ at: Date | null }[]>`SELECT max(created_at) AS at FROM backup_log`;
  return row?.at ? new Date(row.at).getTime() : 0;
}

let timer: ReturnType<typeof setInterval> | undefined;
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    if (!backupPassword()) {
      // Env changes restart the app, so one reminder per start is enough.
      clearInterval(timer);
      throw new Error(
        "Резервные копии базы отключены: задайте в Railway переменную BACKUP_PASSWORD " +
          "(не короче 12 символов). Копия шифруется этим паролем; без него восстановить её нельзя.",
      );
    }
    // The time of the last backup is kept in the database, so redeploys do
    // not cause extra backups: at most one a day.
    if (Date.now() - (await lastBackupAt()) >= DAY_MS) await runBackup();
  } catch (e) {
    reportError("backup", e);
  } finally {
    running = false;
  }
}

/** Check hourly and send a backup when the last one is a day old. Idempotent. */
export function startBackups(): void {
  if (timer || process.env.BACKUP_TO_TELEGRAM === "0") return;
  if (!dbAvailable() || !process.env.BOT_TOKEN?.trim() || ownerIds().length === 0) return;
  // First check a few minutes after boot, once the app has settled.
  setTimeout(() => void tick(), 5 * 60 * 1000).unref();
  timer = setInterval(() => void tick(), CHECK_EVERY_MS);
  timer.unref();
}
