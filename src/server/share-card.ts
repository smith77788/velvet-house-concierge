import { promises as fs } from "node:fs";
import path from "node:path";
import { dbAvailable, sql } from "./db";
import { UPLOAD_DIR, loadSharp, safeStoredName } from "./uploads";
import { TOPIC_CARD_PATH, serveTopicCard } from "./topic-card";
import {
  PROMO_CARD_KEYS,
  PROMO_CARD_PATH,
  PROMO_GEN_PROMPT,
  photoPoster,
  servePromoCard,
} from "./promo-card";
import { generateBackground, imageGenAvailable } from "./image-gen";
import { FRESH_DAYS } from "@/lib/freshness";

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
      AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND p.updated_at <= now()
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

const promoGenPath = (key: string) => path.join(UPLOAD_DIR, `promo-gen-${key}.jpg`);
const promoGenerating = new Set<string>();

/**
 * The AI-generated promo image for a poster key, branded with our corner logo.
 * Served from a persisted file. When it is missing and generation is configured
 * (IMAGE_GEN_API_KEY), a background job creates it — so this request is never
 * slow — and null is returned meanwhile, so the caller shows the plain branded
 * card until the generated image is ready. No model's catalogue photo is used.
 */
export async function generatedPromoJpeg(key: string, thumb: boolean): Promise<Buffer | null> {
  if (!PROMO_CARD_KEYS.includes(key)) return null;
  let full: Buffer | null = null;
  try {
    full = await fs.readFile(promoGenPath(key));
  } catch {
    full = null;
  }
  if (!full) {
    if (imageGenAvailable() && !promoGenerating.has(key)) {
      promoGenerating.add(key);
      void (async () => {
        try {
          const bg = await generateBackground(PROMO_GEN_PROMPT[key] ?? "");
          const jpg = bg ? await photoPoster(bg) : null;
          if (jpg) await fs.writeFile(promoGenPath(key), jpg);
        } catch (e) {
          console.warn("[share] promo generation failed:", (e as Error).message);
        } finally {
          promoGenerating.delete(key);
        }
      })();
    }
    return null;
  }
  if (!thumb) return full;
  const sharp = await loadSharp();
  if (!sharp) return full;
  try {
    return await sharp(full).resize(T_W, T_H, { fit: "cover" }).jpeg({ quality: 80 }).toBuffer();
  } catch {
    return full;
  }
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
    // Ready-made promo poster: the AI-generated image when it is ready,
    // otherwise the plain branded card (never a model's catalogue photo).
    const promo = PROMO_CARD_PATH.exec(pathname);
    if (promo) {
      const gen = await generatedPromoJpeg(promo[1], new URLSearchParams(search).get("s") === "t");
      if (gen) return jpegResponse(gen);
      return await servePromoCard(pathname);
    }
  } catch (e) {
    console.warn("[share] card failed:", (e as Error).message);
  }
  return notFound();
}
