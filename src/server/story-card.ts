import { promises as fs } from "node:fs";
import path from "node:path";
import { dbAvailable, sql } from "./db";
import { UPLOAD_DIR, loadSharp, safeStoredName } from "./uploads";
import { FRESH_DAYS } from "@/lib/freshness";

// Story picture for a model's profile (/story/<profile id>.jpg): the cover
// photo as a 1080×1920 JPEG, the shape and format Telegram stories take, with
// a soft dark fade at the bottom where Telegram lays the caption and link.
// The model posts it from the cabinet (WebApp.shareToStory). Only a
// published public profile has one; closed-catalogue photos never do.

export const STORY_PATH = /^\/story\/([0-9a-f-]{36})\.jpg$/i;
const W = 1080;
const H = 1920;

const FADE = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0.55" stop-color="#090807" stop-opacity="0"/><stop offset="1" stop-color="#090807" stop-opacity="0.85"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/></svg>`,
);

/** The cover photo file of a public profile, or null. */
async function coverOf(profileId: string): Promise<string | null> {
  const [row] = await sql()<{ file_name: string }[]>`
    SELECT ph.file_name FROM profiles p
    JOIN photos ph ON ph.profile_id = p.id
    WHERE p.id = ${profileId} AND p.status = 'published' AND NOT p.private
      AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND p.updated_at <= now()
    ORDER BY ph.sort_order ASC LIMIT 1`;
  return row ? safeStoredName(row.file_name) : null;
}

const cache = new Map<string, { at: number; jpg: Buffer }>();
const CACHE_MS = 10 * 60_000;

export async function serveStoryCard(pathname: string): Promise<Response> {
  const notFound = () =>
    new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const m = STORY_PATH.exec(pathname);
  if (!m || !dbAvailable()) return notFound();
  const id = m[1].toLowerCase();
  try {
    const name = await coverOf(id);
    if (!name) return notFound();
    const key = `${id}:${name}`;
    let hit = cache.get(key);
    if (!hit || Date.now() - hit.at > CACHE_MS) {
      const sharp = await loadSharp();
      if (!sharp) return notFound();
      const src = await fs.readFile(path.join(UPLOAD_DIR, name));
      const jpg = await sharp(src)
        .rotate()
        .resize(W, H, { fit: "cover", position: "attention" })
        .composite([{ input: FADE }])
        .jpeg({ quality: 88, mozjpeg: true })
        .toBuffer();
      if (cache.size > 200) cache.clear();
      hit = { at: Date.now(), jpg };
      cache.set(key, hit);
    }
    return new Response(new Uint8Array(hit.jpg), {
      status: 200,
      headers: {
        "content-type": "image/jpeg",
        "cache-control": "public, max-age=600",
        "x-robots-tag": "noindex, noimageindex",
      },
    });
  } catch (e) {
    console.warn("[story] card failed:", (e as Error).message);
    return notFound();
  }
}
