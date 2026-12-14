import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { IMAGE_WIDTHS } from "@/lib/image";
import { dbAvailable, isPrivatePhotoFile } from "./db";
import { verifyUploadToken } from "./club";

// Photo storage on the Railway volume. In production mount a volume and set
// UPLOAD_DIR to its path (e.g. /data/uploads). Local dev falls back to ./.data.

export const UPLOAD_DIR =
  process.env.UPLOAD_DIR ||
  (process.env.NODE_ENV === "production" ? "/data/uploads" : path.resolve(".data/uploads"));

// Resized copies (/uploads/<name>?w=480) are generated on first request and
// kept here, so cards in the catalog never download the full-size photo.
const VARIANT_DIR = path.join(UPLOAD_DIR, ".variants");

/**
 * Originals of photos replaced by their neural-upscaled copy (see
 * photo-enhance.ts). A dot folder: serveUpload never serves it, so the
 * original of a closed-catalogue photo can't be opened without a signature.
 */
export const ORIGINALS_DIR = path.join(UPLOAD_DIR, ".originals");

/** Where the original of an enhanced "<base>-hd.webp" photo is kept, or null. */
export function originalOf(name: string): string | null {
  const base = path.basename(name, path.extname(name));
  if (!base.endsWith("-hd")) return null;
  return path.join(ORIGINALS_DIR, base.slice(0, -3));
}

/** Longest side of a stored photo; larger uploads are scaled down. */
export const MAX_PHOTO_SIDE = 2560;

/** Reject oversized request bodies before passing them to a native decoder. */
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

/** Decoded pixel cap; keep this explicit even if sharp changes its defaults. */
export const MAX_INPUT_PIXELS = 100_000_000;

/** Only raster formats that are safe and useful for catalogue photos. */
const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp", "gif"]);
const MIME_TO_FORMAT: Record<string, string> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/**
 * Decoded-size cap (width x height) against decompression bombs: a tiny file
 * that declares a huge canvas would otherwise take gigabytes of memory.
 * 100 MP is above any phone camera; sharp's own default is 268 MP.
 */
const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export function safeStoredName(value: string): string | null {
  const base = path.basename(value);
  const ext = path.extname(base).toLowerCase();
  return base === value && base && !base.startsWith(".") && CONTENT_TYPES[ext] ? base : null;
}

type Sharp = typeof import("sharp").default;
let sharpPromise: Promise<Sharp | null> | undefined;

export type PhotoRejectReason =
  | "empty"
  | "too-large"
  | "unsupported-mime"
  | "decoder-unavailable"
  | "unsupported-format"
  | "invalid-dimensions"
  | "animated"
  | "mime-mismatch"
  | "decode-failed"
  | "storage-failed";

export type PhotoSaveResult = { ok: true; name: string } | { ok: false; reason: PhotoRejectReason };

/** sharp is a native module; an unavailable decoder fails the upload closed. */
export function loadSharp(): Promise<Sharp | null> {
  sharpPromise ??= import("sharp")
    .then((m) => m.default)
    .catch((e) => {
      console.error("[uploads] sharp unavailable, photo upload rejected:", e);
      return null;
    });
  return sharpPromise;
}

/**
 * Normalise a photo for the web: apply EXIF orientation, drop all metadata
 * (camera, GPS), cap the size and encode as WebP. Null when it cannot be decoded.
 */
export async function optimizePhotoDetailed(
  buffer: Buffer,
  declaredMime?: string,
): Promise<{ ok: true; buffer: Buffer } | { ok: false; reason: PhotoRejectReason }> {
  if (buffer.length === 0) return { ok: false, reason: "empty" };
  if (buffer.length > MAX_PHOTO_BYTES) return { ok: false, reason: "too-large" };
  const normalizedMime = declaredMime?.split(";", 1)[0].trim().toLowerCase();
  const expectedFormat = normalizedMime ? MIME_TO_FORMAT[normalizedMime] : undefined;
  if (normalizedMime && !expectedFormat) return { ok: false, reason: "unsupported-mime" };
  const sharp = await loadSharp();
  if (!sharp) return { ok: false, reason: "decoder-unavailable" };
  try {
    const input = sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS });
    const metadata = await input.metadata();
    if (!metadata.format || !ALLOWED_FORMATS.has(metadata.format)) {
      return { ok: false, reason: "unsupported-format" };
    }
    if (
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > MAX_INPUT_PIXELS
    ) {
      return { ok: false, reason: "invalid-dimensions" };
    }
    if ((metadata.pages ?? 1) > 1) return { ok: false, reason: "animated" };
    if (expectedFormat && metadata.format !== expectedFormat) {
      return { ok: false, reason: "mime-mismatch" };
    }
    const output = await input
      .rotate()
      .resize(MAX_PHOTO_SIDE, MAX_PHOTO_SIDE, { fit: "inside", withoutEnlargement: true })
      // The stored copy is the source of every resized one: little loss here.
      .webp({ quality: 90, smartSubsample: true, effort: 5 })
      .toBuffer();
    return output.length <= MAX_PHOTO_BYTES
      ? { ok: true, buffer: output }
      : { ok: false, reason: "too-large" };
  } catch (e) {
    console.error("[uploads] could not decode photo:", (e as Error).message);
    return { ok: false, reason: "decode-failed" };
  }
}

/**
 * Persist a photo buffer; returns the stored file name (not the full path), or
 * null when the photo was refused. Only re-encoded photos are stored: original
 * bytes may carry EXIF/GPS (the model's location) or not be an image at all,
 * so a file that cannot be decoded and cleaned is never kept as-is.
 */
export async function savePhoto(buffer: Buffer, declaredMime?: string): Promise<string | null> {
  const result = await savePhotoDetailed(buffer, declaredMime);
  return result.ok ? result.name : null;
}

export async function savePhotoDetailed(
  buffer: Buffer,
  declaredMime?: string,
): Promise<PhotoSaveResult> {
  const optimized = await optimizePhotoDetailed(buffer, declaredMime);
  if (!optimized.ok) return optimized;
  try {
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
    const name = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}.webp`;
    await fs.writeFile(path.join(UPLOAD_DIR, name), optimized.buffer, { flag: "wx" });
    // Resized copies right away, in the background: the catalogue never
    // waits for a resize on a new photo.
    void warmVariants(name).catch(() => {});
    return { ok: true, name };
  } catch (e) {
    console.error("[uploads] could not persist photo:", e);
    return { ok: false, reason: "storage-failed" };
  }
}

const variantName = (name: string, width: number) =>
  `${path.basename(name, path.extname(name))}.w${width}.webp`;

/** Paths of every resized copy of a stored photo. */
export function variantFiles(name: string): string[] {
  return IMAGE_WIDTHS.map((w) => path.join(VARIANT_DIR, variantName(name, w)));
}

// Guests are looking at photos right now: background work (neural upscaling)
// waits. On globalThis: the server is built as more than one bundle.
const activity = globalThis as typeof globalThis & { __photoActivityAt?: number };

/** When a photo was last requested (ms), for background jobs to step aside. */
export function lastPhotoRequestAt(): number {
  return activity.__photoActivityAt ?? 0;
}

// One resize per copy at a time: a gallery asks for several photos at once,
// and two guests opening a new profile must not both resize the same file.
const inFlight = new Map<string, Promise<Buffer | null>>();

/** Resized WebP copy of an upload, created once and then read from disk. */
function readVariant(name: string, width: number): Promise<Buffer | null> {
  const key = variantName(name, width);
  const running = inFlight.get(key);
  if (running) return running;
  const job = makeVariant(name, width).finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

/**
 * Make every resized copy now, so the first guest to open the photo gets it
 * from disk instead of waiting for a resize. Best effort.
 */
export async function warmVariants(name: string): Promise<void> {
  if (!safeStoredName(name)) return;
  for (const w of IMAGE_WIDTHS) await readVariant(name, w);
}

/** Whether every resized copy of a photo is already on disk. */
export async function hasAllVariants(name: string): Promise<boolean> {
  const checks = await Promise.all(
    variantFiles(name).map((f) =>
      fs.access(f).then(
        () => true,
        () => false,
      ),
    ),
  );
  return checks.every(Boolean);
}

async function makeVariant(name: string, width: number): Promise<Buffer | null> {
  const file = path.join(VARIANT_DIR, variantName(name, width));
  try {
    return await fs.readFile(file);
  } catch {
    /* not generated yet */
  }
  const sharp = await loadSharp();
  if (!sharp) return null;
  let tmp: string | undefined;
  try {
    // Read first instead of passing a path to sharp. This prevents libvips from
    // keeping the source file descriptor open after the transform resolves
    // (notably on Windows), which would make profile/photo deletion fail with
    // EBUSY even though the resize response was already delivered.
    const source = await fs.readFile(path.join(UPLOAD_DIR, name));
    const out = await sharp(source, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize(Math.min(width, MAX_PHOTO_SIDE), undefined, { withoutEnlargement: true })
      .webp({ quality: 84, smartSubsample: true })
      .toBuffer();
    if (out.length > MAX_PHOTO_BYTES) return null;
    await fs.mkdir(VARIANT_DIR, { recursive: true });
    // Write to a temp name first so a concurrent reader never sees half a file.
    tmp = `${file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(tmp, out);
    await fs.rename(tmp, file);
    tmp = undefined;
    return out;
  } catch (e) {
    console.error(`[uploads] could not create ${width}px copy of ${name}:`, e);
    return null;
  } finally {
    if (tmp) await fs.unlink(tmp).catch(() => {});
  }
}

// Open-catalogue photos never change under a name, but a profile can later be
// moved into the closed catalogue, after which its photos must be served only
// with a signature. So no year-long "immutable": browsers keep a photo for a
// day, shared caches (CDN/proxy) for an hour. For a week after that the
// browser shows its copy at once and re-checks it in the background; the
// check is answered with a tiny 304 (see the ETag below), so a returning
// guest on mobile data in Russia or the UAE does not download the catalogue
// again across the ocean. The privacy check still runs on every re-check.
const PUBLIC_CACHE = "public, max-age=86400, s-maxage=3600, stale-while-revalidate=604800";
// Signed closed-catalogue photos: the viewer's browser only, never a shared cache.
const PRIVATE_CACHE = "private, max-age=3600";
// Privacy could not be checked (DB blip): serve, but let nobody keep a copy.
const UNKNOWN_CACHE = "no-store";

// Short cache so a profile moved into the closed catalogue is locked quickly.
const privacyCache = new Map<string, { value: boolean; at: number }>();
/** How old a cached answer may be when the live lookup fails. */
const STALE_PRIVACY_MS = 10 * 60_000;

/** true/false, or null when the lookup failed. */
async function privatePhoto(name: string): Promise<boolean | null> {
  // In production, an unavailable DB must not downgrade private media to
  // public media. Local development without a configured DB keeps the old
  // public behavior so the upload route remains usable in isolation.
  if (!dbAvailable()) return process.env.NODE_ENV === "production" ? null : false;
  const hit = privacyCache.get(name);
  if (hit && Date.now() - hit.at < 30_000) return hit.value;
  try {
    const value = await isPrivatePhotoFile(name);
    if (privacyCache.size > 5000) privacyCache.clear();
    privacyCache.set(name, { value, at: Date.now() });
    return value;
  } catch (e) {
    // Public photos must keep working when the DB blips. File names are random,
    // so an unsigned private photo is still not discoverable.
    console.error("[uploads] privacy lookup failed:", e);
    // An answer from the last few minutes beats a 503: without it a short DB
    // blip blanks every photo in the catalogue. Older than that, fail closed.
    if (hit && Date.now() - hit.at < STALE_PRIVACY_MS) return hit.value;
    return null;
  }
}

/**
 * Serve a stored file for a /uploads/<name> request. Guards against traversal.
 * `?w=<width>` (one of IMAGE_WIDTHS) returns a resized WebP copy instead.
 */
export async function serveUpload(
  pathname: string,
  search = "",
  ifNoneMatch: string | null = null,
): Promise<Response> {
  let rel: string;
  try {
    rel = decodeURIComponent(pathname.replace(/^\/uploads\//, ""));
  } catch {
    return new Response("Not found", { status: 404 }); // malformed %-escape
  }
  const name = safeStoredName(rel);
  if (!name) {
    return new Response("Not found", { status: 404 });
  }
  const params = new URLSearchParams(search);
  activity.__photoActivityAt = Date.now();
  // Closed-catalogue photos need a valid signature (see signedUploadUrl).
  const isPrivate = await privatePhoto(name);
  // If the privacy lookup failed while a DB is configured, fail closed. Serving
  // an unknown photo as public during a DB outage would turn a transient
  // availability problem into a private-catalogue data leak.
  if (isPrivate === null) {
    return new Response("Temporarily unavailable", {
      status: 503,
      headers: { "cache-control": "no-store", "retry-after": "30" },
    });
  }
  if (isPrivate && !verifyUploadToken(name, params.get("t"))) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const cache = isPrivate ? PRIVATE_CACHE : isPrivate === null ? UNKNOWN_CACHE : PUBLIC_CACHE;
  const headers = (contentType: string): Record<string, string> => ({
    "content-type": contentType,
    "cache-control": cache,
    etag,
    // Closed-catalogue photos stay out of image search even if a link leaks.
    ...(isPrivate ? { "x-robots-tag": "noindex, noimageindex" } : {}),
  });
  const width = Number(params.get("w"));
  const sized = (IMAGE_WIDTHS as readonly number[]).includes(width);
  // A stored name never gets other bytes (new photos and enhanced copies get
  // new names; resized copies are made from it the same way every time), so
  // the name and width identify the content. Checked after the privacy gate:
  // a 304 is only ever given to someone allowed to see the photo.
  const etag = `"${name}${sized ? `.w${width}` : ""}"`;
  // Only while the photo is still stored: a deleted one must stop showing.
  if (ifNoneMatch && etagMatches(ifNoneMatch, etag) && (await stored(name))) {
    return new Response(null, { status: 304, headers: { etag, "cache-control": cache } });
  }
  if (sized) {
    const variant = await readVariant(name, width);
    if (variant) {
      return new Response(new Uint8Array(variant), {
        status: 200,
        headers: headers("image/webp"),
      });
    }
    // Fall through to the original when resizing is unavailable.
  }
  try {
    const data = await fs.readFile(path.join(UPLOAD_DIR, name));
    const ct = CONTENT_TYPES[path.extname(name).toLowerCase()] || "application/octet-stream";
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: headers(ct),
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

const stored = (name: string) =>
  fs.access(path.join(UPLOAD_DIR, name)).then(
    () => true,
    () => false,
  );

/** If-None-Match holds our tag (or "*"); weak "W/" forms count, as for GET. */
function etagMatches(header: string, etag: string): boolean {
  return header
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .some((tag) => tag === etag || tag === "*");
}

export async function deletePhotoFile(name: string): Promise<void> {
  const base = safeStoredName(name);
  if (!base) return;
  await Promise.all(
    [
      path.join(UPLOAD_DIR, base),
      ...variantFiles(base),
      // The original an enhanced photo replaced goes too.
      ...[originalOf(base)].filter((f): f is string => !!f),
    ].map((f) =>
      fs.unlink(f).catch(() => {
        /* already gone */
      }),
    ),
  );
}

/** Remove locally stored uploads (absolute URLs added from the admin are skipped). */
export async function deletePhotoFiles(names: string[]): Promise<void> {
  await Promise.all(names.filter((n) => !/^https?:\/\//i.test(n)).map((n) => deletePhotoFile(n)));
}
