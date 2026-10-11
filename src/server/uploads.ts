import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// Photo storage on the Railway volume. In production mount a volume and set
// UPLOAD_DIR to its path (e.g. /data/uploads). Local dev falls back to ./.data.

export const UPLOAD_DIR =
  process.env.UPLOAD_DIR ||
  (process.env.NODE_ENV === "production" ? "/data/uploads" : path.resolve(".data/uploads"));

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

async function ensureDir() {
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
}

/** Persist a photo buffer; returns the stored file name (not the full path). */
export async function savePhoto(buffer: Buffer, ext = ".jpg"): Promise<string> {
  await ensureDir();
  const safeExt = ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  const name = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${safeExt}`;
  await fs.writeFile(path.join(UPLOAD_DIR, name), buffer);
  return name;
}

/** Serve a stored file for a /uploads/<name> request. Guards against traversal. */
export async function serveUpload(pathname: string): Promise<Response> {
  const rel = decodeURIComponent(pathname.replace(/^\/uploads\//, ""));
  const name = path.basename(rel); // strip any directory component
  if (!name || name !== rel) return new Response("Not found", { status: 404 });
  const full = path.join(UPLOAD_DIR, name);
  try {
    const data = await fs.readFile(full);
    const ct = CONTENT_TYPES[path.extname(name)] || "application/octet-stream";
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        "content-type": ct,
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

export async function deletePhotoFile(name: string): Promise<void> {
  try {
    await fs.unlink(path.join(UPLOAD_DIR, path.basename(name)));
  } catch {
    /* already gone */
  }
}

/** Remove locally stored uploads (absolute URLs added from the admin are skipped). */
export async function deletePhotoFiles(names: string[]): Promise<void> {
  await Promise.all(names.filter((n) => !/^https?:\/\//i.test(n)).map((n) => deletePhotoFile(n)));
}
