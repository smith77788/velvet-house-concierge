import { promises as fs } from "node:fs";
import path from "node:path";
import { dbAvailable, sql } from "./db";
import { UPLOAD_DIR, loadSharp, safeStoredName } from "./uploads";
import { TOPIC_CARD_PATH, serveTopicCard } from "./topic-card";
import { PROMO_CARD_KEYS, PROMO_CARD_PATH, photoPoster, servePromoCard } from "./promo-card";

// Pictures for inline cards (@bot in any chat, see src/bot/inline.ts).
// Telegram takes only JPEG for an inline photo result, and the stored photos
// are WebP (or an admin-added https URL), so /share/p/<profile id>.jpg turns a
// public profile's cover into a 4:5 JPEG; ?s=t is the small thumbnail of the
// results list. Only published public profiles — closed-catalogue photos never
// leave the app. A cover may be a locally stored file or an https URL the owner
// pasted in the admin panel; both are read through loadCover() and re-encoded.

const FETCH_TIMEOUT_MS = 6000;
const MAX_FETCH_BYTES = 12 * 1024 * 1024;

/** Read a cover for rendering: a stored upload by name, or an https URL fetched. */
async function loadCover(fileOrUrl: string): Promise<Buffer | null> {
  if (/^https:\/\//i.test(fileOrUrl)) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
      const res = await fetch(fileOrUrl, { signal: ctrl.signal, redirect: "follow" }).finally(() =>
        clearTimeout(timer),
      );
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length && buf.length <= MAX_FETCH_BYTES ? buf : null;
    } catch {
      return null;
    }
  }
  const name = safeStoredName(fileOrUrl);
  if (!name) return null;
  try {
    return await fs.readFile(path.join(UPLOAD_DIR, name));
  } catch {
    return null;
  }
}

export const SHARE_PROFILE_PATH = /^\/share\/p\/([0-9a-f-]{36})\.jpg$/i;

const P_W = 960;
const P_H = 1200;
const T_W = 240;
const T_H = 300;

const notFound = () =>
  new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });

const jpegResponse = (jpg: Buffer) =>
  new Response(new Uint8Array(jpg), {
    status: 200,
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "public, max-age=600",
      "x-robots-tag": "noindex, noimageindex",
    },
  });

const cache = new Map<string, { at: number; jpg: Buffer }>();
const CACHE_MS = 10 * 60_000;

async function cached(key: string, make: () => Promise<Buffer | null>): Promise<Buffer | null> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.jpg;
  const jpg = await make();
  if (!jpg) return null;
  if (cache.size > 300) cache.clear();
  cache.set(key, { at: Date.now(), jpg });
  return jpg;
}

/** The cover photo of a public profile (stored name or https URL), or null. */
async function coverOf(profileId: string): Promise<string | null> {
  const [row] = await sql()<{ file_name: string }[]>`
    SELECT ph.file_name FROM profiles p
    JOIN photos ph ON ph.profile_id = p.id
    WHERE p.id = ${profileId} AND p.status = 'published' AND NOT p.private
    ORDER BY ph.sort_order ASC LIMIT 1`;
  if (!row) return null;
  return /^https:\/\//i.test(row.file_name) ? row.file_name : safeStoredName(row.file_name);
}

export async function profileShareJpeg(profileId: string, thumb = false): Promise<Buffer | null> {
  if (!dbAvailable()) return null;
  const cover = await coverOf(profileId.toLowerCase());
  if (!cover) return null;
  return cached(`p:${profileId}:${cover}:${thumb ? "t" : "f"}`, async () => {
    const sharp = await loadSharp();
    if (!sharp) return null;
    const src = await loadCover(cover);
    if (!src) return null;
    // No dark overlay: Telegram shows the caption below the photo, so the
    // picture itself stays clean.
    const [w, h] = thumb ? [T_W, T_H] : [P_W, P_H];
    const img = sharp(src).rotate().resize(w, h, { fit: "cover", position: "attention" });
    return img.jpeg({ quality: thumb ? 80 : 88, mozjpeg: true }).toBuffer();
  });
}

/**
 * A promo poster built on a real public profile's cover: the photo fills the
 * frame, our logo and the poster's headline sit over it. Null when the profile
 * is not public or its cover can't be read (the caller falls back to the plain
 * branded card, so Telegram never gets a broken picture).
 */
export async function promoPhotoJpeg(
  key: string,
  profileId: string,
  thumb = false,
): Promise<Buffer | null> {
  if (!dbAvailable() || !PROMO_CARD_KEYS.includes(key)) return null;
  const cover = await coverOf(profileId.toLowerCase());
  if (!cover) return null;
  return cached(`promo:${key}:${cover}:${thumb ? "t" : "f"}`, async () => {
    const src = await loadCover(cover);
    if (!src) return null;
    const jpg = await photoPoster(src);
    if (!jpg || !thumb) return jpg;
    const sharp = await loadSharp();
    if (!sharp) return jpg;
    return sharp(jpg).resize(T_W, T_H, { fit: "cover" }).jpeg({ quality: 80 }).toBuffer();
  });
}

export async function serveShareCard(pathname: string, search = ""): Promise<Response> {
  try {
    const p = SHARE_PROFILE_PATH.exec(pathname);
    if (p) {
      const thumb = new URLSearchParams(search).get("s") === "t";
      const jpg = await profileShareJpeg(p[1], thumb);
      return jpg ? jpegResponse(jpg) : notFound();
    }
    // Bespoke branded picture for a system card (gift, privacy, premium…).
    if (TOPIC_CARD_PATH.test(pathname)) return await serveTopicCard(pathname);
    // Ready-made promo poster: on a real profile photo when ?p=<profile id> is
    // given (inline posts), otherwise the plain branded card.
    const promo = PROMO_CARD_PATH.exec(pathname);
    if (promo) {
      const q = new URLSearchParams(search);
      const pid = q.get("p") ?? "";
      if (/^[0-9a-f-]{36}$/i.test(pid)) {
        const jpg = await promoPhotoJpeg(promo[1], pid, q.get("s") === "t");
        if (jpg) return jpegResponse(jpg);
      }
      return await servePromoCard(pathname);
    }
  } catch (e) {
    console.warn("[share] card failed:", (e as Error).message);
  }
  return notFound();
}
