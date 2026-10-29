import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { sql } from "./db";
import { decryptBackup, encryptBackup } from "./backup-crypto";
import type { PhotoAssetManifest, PhotoAssetManifestEntry } from "./photo-backup-manifest";
import { UPLOAD_DIR } from "./uploads";

// Photos live only on the Railway upload volume, and the daily database
// backup carries just their hashes. Losing the volume used to lose every
// profile photo for good. Now each photo is sent to the owners once, inside
// an encrypted archive (same AES-256-GCM format and BACKUP_PASSWORD as the
// database copy), and remembered in photo_backup_log so the next day sends
// only new or changed files. scripts/restore-photos.mjs unpacks the archives
// back onto a volume.

export const PHOTO_ARCHIVE_FORMAT = "trump-curves-photos" as const;
/** Photos are already compressed; an archive stays under Telegram's 50 MB with room for headers. */
export const PHOTO_PART_MAX_BYTES = 45 * 1024 * 1024;
/** Parts sent per daily run: a large first backlog spreads over a few days. */
export const PHOTO_PARTS_PER_RUN = 8;
const SAFE_NAME = /^[^\\/.][^\\/]*\.(?:jpe?g|png|webp|gif)$/i;

export type PhotoArchiveManifest = {
  format: typeof PHOTO_ARCHIVE_FORMAT;
  version: 1;
  createdAt: string;
  files: PhotoAssetManifestEntry[];
};

export type PhotoBackupPlan = {
  parts: PhotoAssetManifestEntry[][];
  /** Files that can never fit one archive. */
  oversized: PhotoAssetManifestEntry[];
  /** Pending files beyond this run's part limit. */
  deferred: number;
};

/**
 * Split the photos not yet backed up (or changed since: same name, other
 * hash) into archive-sized parts, in name order.
 */
export function planPhotoBackup(
  files: PhotoAssetManifestEntry[],
  done: Map<string, string>,
  maxBytes = PHOTO_PART_MAX_BYTES,
  maxParts = PHOTO_PARTS_PER_RUN,
): PhotoBackupPlan {
  const pending = files.filter((f) => SAFE_NAME.test(f.name) && done.get(f.name) !== f.sha256);
  const parts: PhotoAssetManifestEntry[][] = [];
  const oversized: PhotoAssetManifestEntry[] = [];
  let deferred = 0;
  let current: PhotoAssetManifestEntry[] = [];
  let size = 0;
  for (const file of pending) {
    if (file.bytes > maxBytes) {
      oversized.push(file);
      continue;
    }
    if (current.length && size + file.bytes > maxBytes) {
      parts.push(current);
      current = [];
      size = 0;
    }
    if (parts.length >= maxParts) {
      deferred++;
      continue;
    }
    current.push(file);
    size += file.bytes;
  }
  if (current.length && parts.length < maxParts) parts.push(current);
  return { parts, oversized, deferred };
}

/** An unencrypted archive: manifest.json plus the photos, stored without recompression. */
export function packPhotoArchive(
  files: { entry: PhotoAssetManifestEntry; data: Uint8Array }[],
  createdAt = new Date().toISOString(),
): Uint8Array {
  const manifest: PhotoArchiveManifest = {
    format: PHOTO_ARCHIVE_FORMAT,
    version: 1,
    createdAt,
    files: files.map((f) => f.entry),
  };
  const zip: Record<string, Uint8Array> = { "manifest.json": strToU8(JSON.stringify(manifest)) };
  for (const f of files) zip[`photos/${f.entry.name}`] = f.data;
  return zipSync(zip, { level: 0 });
}

/**
 * Decrypt and check an archive: every listed photo is present, has a safe
 * name and matches its hash. Throws on anything else.
 */
export function openPhotoArchive(
  file: Buffer,
  password: string,
): { manifest: PhotoArchiveManifest; photos: Map<string, Uint8Array> } {
  const files = unzipSync(new Uint8Array(decryptBackup(file, password)));
  const rawManifest = files["manifest.json"];
  if (!rawManifest) throw new Error("photo archive has no manifest");
  const manifest = JSON.parse(strFromU8(rawManifest)) as PhotoArchiveManifest;
  if (manifest?.format !== PHOTO_ARCHIVE_FORMAT || manifest.version !== 1)
    throw new Error("not a supported photo archive");
  if (!Array.isArray(manifest.files)) throw new Error("photo archive manifest has no files");
  const photos = new Map<string, Uint8Array>();
  for (const entry of manifest.files) {
    if (!SAFE_NAME.test(entry?.name ?? "")) throw new Error("photo archive has an unsafe name");
    const data = files[`photos/${entry.name}`];
    if (!data) throw new Error(`photo archive is missing ${entry.name}`);
    if (createHash("sha256").update(data).digest("hex") !== entry.sha256)
      throw new Error(`photo ${entry.name} does not match its hash`);
    photos.set(entry.name, data);
  }
  return { manifest, photos };
}

/** "trump-curves-photos-2026-10-29T03-15-00-1of3.vhp": a manual run the same day gets its own name. */
export function photoArchiveFileName(at: string, part: number, parts: number): string {
  const stamp = at.slice(0, 19).replace(/:/g, "-");
  return `${PHOTO_ARCHIVE_FORMAT}-${stamp}-${part}of${parts}.vhp`;
}

async function ensurePhotoBackupLog(): Promise<void> {
  await sql()`
    CREATE TABLE IF NOT EXISTS photo_backup_log (
      name TEXT PRIMARY KEY,
      sha256 TEXT NOT NULL,
      bytes BIGINT NOT NULL DEFAULT 0,
      archive TEXT NOT NULL,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
}

async function backedUp(): Promise<Map<string, string>> {
  await ensurePhotoBackupLog();
  const rows = await sql()<{ name: string; sha256: string }[]>`
    SELECT name, sha256 FROM photo_backup_log`;
  return new Map(rows.map((r) => [r.name, r.sha256]));
}

export type PhotoBackupResult = {
  partsSent: number;
  filesSent: number;
  oversized: string[];
  deferred: number;
  failed: string[];
};

type Send = (
  file: Buffer,
  fileName: string,
  caption: string,
) => Promise<{ sent: number; failed: string[] }>;

/**
 * Send the photos that are not backed up yet. Stops at the first part no
 * owner received, so nothing unsent is ever logged as saved.
 */
export async function runPhotoBackup(
  manifest: PhotoAssetManifest,
  password: string,
  send: Send,
  dir = UPLOAD_DIR,
): Promise<PhotoBackupResult> {
  const plan = planPhotoBackup(manifest.files, await backedUp());
  const result: PhotoBackupResult = {
    partsSent: 0,
    filesSent: 0,
    oversized: plan.oversized.map((f) => f.name),
    deferred: plan.deferred,
    failed: [],
  };
  for (const [i, part] of plan.parts.entries()) {
    const files: { entry: PhotoAssetManifestEntry; data: Uint8Array }[] = [];
    for (const entry of part) {
      try {
        const data = await fs.readFile(path.join(dir, entry.name));
        // Changed since the manifest was made: tomorrow's run takes the new one.
        if (createHash("sha256").update(data).digest("hex") === entry.sha256)
          files.push({ entry, data });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    if (!files.length) continue;
    const name = photoArchiveFileName(manifest.generatedAt, i + 1, plan.parts.length);
    const file = encryptBackup(Buffer.from(packPhotoArchive(files)), password);
    const left = plan.parts.slice(i + 1).reduce((n, p) => n + p.length, 0) + plan.deferred;
    const caption = [
      `Фото анкет, часть ${i + 1} из ${plan.parts.length}: ${files.length} шт., зашифровано паролем BACKUP_PASSWORD.`,
      "Сохраните файл: фото больше нигде не копируются.",
      left ? `Ещё не скопировано: ${left} фото (уйдут следующими).` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const delivery = await send(file, name, caption);
    if (delivery.sent === 0) {
      result.failed.push(...(delivery.failed.length ? delivery.failed : ["no owners"]));
      break;
    }
    result.failed.push(...delivery.failed);
    const rows = files.map(({ entry }) => ({
      name: entry.name,
      sha256: entry.sha256,
      bytes: entry.bytes,
      archive: name,
    }));
    await sql()`
      INSERT INTO photo_backup_log ${sql()(rows, "name", "sha256", "bytes", "archive")}
      ON CONFLICT (name) DO UPDATE
      SET sha256 = EXCLUDED.sha256, bytes = EXCLUDED.bytes,
          archive = EXCLUDED.archive, sent_at = now()`;
    result.partsSent++;
    result.filesSent += files.length;
  }
  return result;
}
