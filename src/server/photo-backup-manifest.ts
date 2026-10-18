import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { UPLOAD_DIR } from "./uploads";

const PHOTO_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
const DEFAULT_MAX_FILES = 10_000;

export type PhotoAssetManifestEntry = {
  name: string;
  bytes: number;
  sha256: string;
};

export type PhotoAssetManifest = {
  generatedAt: string;
  files: PhotoAssetManifestEntry[];
  truncated: boolean;
};

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  const stream = createReadStream(filePath);
  for await (const chunk of stream) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * Record the current, served photo assets without copying their contents into
 * the database backup. Dot-directories contain variants/originals and are
 * intentionally excluded: only files referenced by the public upload layer
 * are part of this manifest.
 */
export async function buildPhotoAssetManifest(
  maxFiles = DEFAULT_MAX_FILES,
): Promise<PhotoAssetManifest> {
  const files: PhotoAssetManifestEntry[] = [];
  if (!Number.isSafeInteger(maxFiles) || maxFiles <= 0) {
    return { generatedAt: new Date().toISOString(), files, truncated: false };
  }

  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(UPLOAD_DIR, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { generatedAt: new Date().toISOString(), files, truncated: false };
    }
    throw error;
  }

  const candidates = entries
    .filter(
      (entry) => entry.isFile() && PHOTO_EXTENSIONS.has(path.extname(entry.name).toLowerCase()),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const truncated = candidates.length > maxFiles;
  for (const entry of candidates.slice(0, maxFiles)) {
    const name = entry.name;
    const filePath = path.join(UPLOAD_DIR, name);
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size < 0) continue;
      files.push({ name, bytes: stat.size, sha256: await sha256File(filePath) });
    } catch (error) {
      // A concurrent deletion is not a reason to fail the database backup;
      // the missing file is visible through the manifest count on the next run.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return { generatedAt: new Date().toISOString(), files, truncated };
}
