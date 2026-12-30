import { gzipSync } from "node:zlib";
import { dbAvailable, ensureSchema, sql } from "./db";
import { ownerIds } from "./telegram-auth";
import { reportError } from "./alerts";
import { backupPassword, encryptBackup } from "./backup-crypto";
import { withDistributedJobLock } from "./distributed-job-lock";
import { noteJob } from "./job-health";
import { buildPhotoAssetManifest, type PhotoAssetManifest } from "./photo-backup-manifest";
import { runPhotoBackup, type PhotoBackupResult } from "./photo-backup";

// Daily database backup, sent to the admins in Telegram as a file. Railway's
// Postgres has no backups on the basic plan, so without this a broken volume
// or a wrong DELETE would lose every profile and request for good.
//
// The file is gzipped JSON, encrypted with BACKUP_PASSWORD (see
// backup-crypto.ts): it holds guests' contacts, so it is never sent in the
// clear. Without a password no backup is sent; admins are told once a day to
// set one. Inside: every table of the public schema, parents before
// children, so scripts/restore-backup.mjs can load it back in order. Photos
// live on the upload volume: after the database copy, new and changed photos
// follow in their own encrypted archives (photo-backup.ts).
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
  /** Hash-only inventory of the upload volume; photo contents stay external. */
  photoManifest?: PhotoAssetManifest;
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
  if (backup.photoManifest !== undefined) {
    const manifest = backup.photoManifest;
    if (
      !manifest ||
      typeof manifest !== "object" ||
      typeof manifest.generatedAt !== "string" ||
      !Array.isArray(manifest.files) ||
      typeof manifest.truncated !== "boolean"
    ) {
      throw new Error("backup contains an invalid photo manifest");
    }
    for (const file of manifest.files) {
      if (
        !file ||
        typeof file !== "object" ||
        typeof file.name !== "string" ||
        !/^[^\\/.][^\\/]*\.(?:jpe?g|png|webp|gif)$/i.test(file.name) ||
        !Number.isSafeInteger(file.bytes) ||
        file.bytes < 0 ||
        !/^[a-f0-9]{64}$/i.test(file.sha256)
      ) {
        throw new Error("backup contains an invalid photo manifest entry");
      }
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

/** Short-lived rate-limit windows: nothing to restore, so never backed up. */
const NEVER_BACKED_UP = new Set(["app_rate_limits"]);
/**
 * Bulky tables a restore can do without (analytics events). Left out only
 * when the full copy would not fit in one Telegram file, so the profiles,
 * requests and payments are still saved every day.
 */
export const DROPPABLE_WHEN_LARGE = ["events"] as const;

export class BackupTooLargeError extends Error {
  constructor(bytes: number) {
    super(
      `резервная копия весит ${Math.round(bytes / 1048576)} МБ даже без аналитики, ` +
        "а Telegram принимает файлы до 50 МБ",
    );
    this.name = "BackupTooLargeError";
  }
}

export async function createBackup(skip: readonly string[] = []): Promise<Backup> {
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
  const leftOut = new Set([...NEVER_BACKED_UP, ...skip]);
  const order = orderByDependencies(
    tables.map((t) => t.name).filter((name) => !leftOut.has(name)),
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
  out.photoManifest = await buildPhotoAssetManifest();
  return out;
}

export function backupFileName(day: string): string {
  return `${BACKUP_FORMAT}-${day}.vhb`;
}

/** Telegram's limit for a document caption. */
export const CAPTION_MAX = 1024;

/**
 * The file's caption: a short summary, always under Telegram's limit. (Row
 * counts of every table used to go here; with 50+ tables the caption grew
 * past 1024 characters and Telegram rejected the file with HTTP 400.)
 */
export function backupCaption(day: string, tables: Backup["tables"]): string {
  const rows = (name: string) => tables.find((t) => t.name === name)?.rows.length;
  const total = tables.reduce((n, t) => n + t.rows.length, 0);
  const key = (
    [
      ["анкет", rows("profiles")],
      ["заявок", rows("leads")],
      ["клиентов", rows("clients")],
    ] as const
  )
    .filter(([, n]) => n !== undefined)
    .map(([label, n]) => `${label}: ${n}`)
    .join(" · ");
  return [
    `Резервная копия базы за ${day}, зашифрована паролем BACKUP_PASSWORD. Сохраните файл.`,
    `Таблиц: ${tables.length}, записей: ${total}.`,
    key,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, CAPTION_MAX);
}

/** Send the file to every owner; returns how many got it and why the rest did not. */
export async function sendToAdmins(
  file: Buffer,
  fileName: string,
  caption: string,
): Promise<{ sent: number; failed: string[] }> {
  const token = process.env.BOT_TOKEN?.trim();
  const out = { sent: 0, failed: [] as string[] };
  if (!token) return out;
  for (const chatId of ownerIds()) {
    try {
      const form = new FormData();
      form.append("chat_id", String(chatId));
      form.append("caption", caption);
      form.append("document", new Blob([new Uint8Array(file)]), fileName);
      const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(120_000),
      });
      if (res.ok) {
        out.sent++;
        continue;
      }
      // Telegram says why (e.g. "chat not found"): keep it for the alert.
      const why = await res
        .json()
        .then((j: { description?: string }) => j?.description)
        .catch(() => undefined);
      out.failed.push(`${chatId}: HTTP ${res.status}${why ? ` (${why})` : ""}`);
    } catch (e) {
      out.failed.push(`${chatId}: ${(e as Error).message}`);
    }
  }
  return out;
}

export type BackupDelivery = {
  sent: number;
  failed: string[];
  bytes: number;
  /** New/changed photos sent after the database copy; error when that step failed. */
  photos?: PhotoBackupResult | { error: string };
};

/**
 * Make a backup and send it to the owners. A copy at least one owner got is
 * logged as done. Throws when it can't be made (no password, too large).
 */
export async function makeAndSendBackup(): Promise<BackupDelivery> {
  const password = backupPassword();
  if (!password) throw new Error("BACKUP_PASSWORD is not set");
  let backup = await createBackup();
  let file = encryptBackup(gzipSync(JSON.stringify(backup)), password);
  let note = "";
  if (file.length > MAX_BYTES) {
    // Too big for Telegram: save what matters without the analytics events.
    backup = await createBackup(DROPPABLE_WHEN_LARGE);
    file = encryptBackup(gzipSync(JSON.stringify(backup)), password);
    note = "Без истории аналитики (events): полная копия не помещается в 50 МБ.";
  }
  if (file.length > MAX_BYTES) throw new BackupTooLargeError(file.length);
  const day = backup.createdAt.slice(0, 10);
  const caption = note
    ? `${backupCaption(day, backup.tables)}\n${note}`.slice(0, CAPTION_MAX)
    : backupCaption(day, backup.tables);
  const { sent, failed } = await sendToAdmins(file, backupFileName(day), caption);
  if (sent > 0) {
    await lastBackupAt(); // makes sure backup_log exists
    await sql()`
      INSERT INTO backup_log (created_at, bytes) VALUES (now(), ${file.length})`;
    console.log(`[backup] sent ${file.length} bytes to ${sent} owner(s)`);
  }
  const delivery: BackupDelivery = { sent, failed, bytes: file.length };
  // Photos only after a database copy got through, and never at its expense.
  if (sent > 0 && backup.photoManifest) {
    try {
      delivery.photos = await runPhotoBackup(backup.photoManifest, password, sendToAdmins);
    } catch (e) {
      delivery.photos = { error: (e as Error).message };
    }
  }
  return delivery;
}

/** A line for the owner about the photo copy, or null when there is nothing to say. */
export function photoBackupProblem(photos: BackupDelivery["photos"]): string | null {
  if (!photos) return null;
  if ("error" in photos) return `фото не скопированы: ${photos.error}`;
  const notes: string[] = [];
  if (photos.failed.length) notes.push(`фото доставлены не всем: ${photos.failed.join("; ")}`);
  if (photos.oversized.length)
    notes.push(`фото больше 45 МБ не копируются: ${photos.oversized.slice(0, 5).join(", ")}`);
  return notes.length ? notes.join("; ") : null;
}

/** The scheduled pass and manual backup must not upload concurrently. */
export function withBackupDeliveryLock<T>(job: () => Promise<T>) {
  return withDistributedJobLock("job:backup", job);
}

/** Make a backup now and send it to the admins (the daily run). */
export async function runBackup(): Promise<void> {
  const { sent, failed, photos } = await makeAndSendBackup();
  // Nobody got it: try again next hour (the alert says why).
  if (sent === 0) throw new Error(`backup not delivered: ${failed.join("; ") || "no owners"}`);
  // Some owners got it: the copy is safe; tell about the others once.
  if (failed.length) reportError("backup", new Error(`not delivered to ${failed.join("; ")}`));
  const photoProblem = photoBackupProblem(photos);
  if (photoProblem) reportError("photo-backup", new Error(photoProblem));
}

/** When the last copy reached an owner, or null if never. */
export async function lastBackupDate(): Promise<Date | null> {
  const at = await lastBackupAt();
  return at ? new Date(at) : null;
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
/** After a copy too large to send, the next try waits a day, not an hour. */
let tooLargeUntil = 0;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await withBackupDeliveryLock(async () => {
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
      if (Date.now() < tooLargeUntil) return;
      if (Date.now() - (await lastBackupAt()) >= DAY_MS) await runBackup();
      noteJob("backup");
    });
  } catch (e) {
    noteJob("backup", e);
    // Rebuilding a copy that cannot be sent every hour only loads the server
    // and repeats the same alert.
    if (e instanceof BackupTooLargeError) tooLargeUntil = Date.now() + DAY_MS;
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
