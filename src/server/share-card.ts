import { promises as fs } from "node:fs";
import path from "node:path";
import { dbAvailable, sql } from "./db";
import { UPLOAD_DIR, loadSharp, safeStoredName } from "./uploads";
import { TOPIC_CARD_PATH, serveTopicCard } from "./topic-card";

// Pictures for inline cards (@bot in any chat, see src/bot/inline.ts).
// Telegram takes only JPEG for an inline photo result, and the stored photos
// are WebP (or an admin-added https URL), so these routes turn them into JPEGs:
// • /share/p/<profile id>.jpg — a public profile's cover, 4:5; ?s=t is the
//   small thumbnail of the results list.
// • /share/invite.jpg — the recommendation picture: the covers of up to
//   three different public profiles side by side with the brand mark on top.
// Only published public profiles: closed-catalogue photos never leave the app.
// A cover may be a locally stored file or an https URL the owner pasted in the
// admin panel; both are read through loadCover() and re-encoded as JPEG.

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
export const SHARE_INVITE_PATH = /^\/share\/invite\.jpg$/;

const P_W = 960;
const P_H = 1200;
const T_W = 240;
const T_H = 300;
const I_W = 1200;
const I_H = 630;

const fade = (w: number, h: number, from = 0.6, to = 0.8) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="${from}" stop-color="#090807" stop-opacity="0"/><stop offset="1" stop-color="#090807" stop-opacity="${to}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`,
  );

/** Gold hairlines between the collage panels and a frame, like the site's cards. */
function frame(panels: number): Buffer {
  const panelW = I_W / panels;
  const dividers = Array.from(
    { length: panels - 1 },
    (_, i) =>
      `<rect x="${(i + 1) * panelW - 1}" y="0" width="2" height="${I_H}" fill="#c9a24a" fill-opacity="0.55"/>`,
  ).join("");
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${I_W}" height="${I_H}">` +
      `<defs><radialGradient id="r" cx="0.5" cy="0.62" r="0.32"><stop offset="0" stop-color="#090807" stop-opacity="0.75"/><stop offset="1" stop-color="#090807" stop-opacity="0"/></radialGradient></defs>` +
      `<rect width="${I_W}" height="${I_H}" fill="url(#r)"/>` +
      dividers +
      `<rect x="10" y="10" width="${I_W - 20}" height="${I_H - 20}" fill="none" stroke="#c9a24a" stroke-opacity="0.7" stroke-width="2"/>` +
      `</svg>`,
  );
}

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

/** Covers for the recommendation collage: top profiles first, then featured, then newest. */
async function collageCovers(): Promise<string[]> {
  const rows = await sql()<{ file_name: string }[]>`
    SELECT DISTINCT ON (p.id) ph.file_name, p.top_until, p.featured, p.created_at
    FROM profiles p JOIN photos ph ON ph.profile_id = p.id
    WHERE p.status = 'published' AND NOT p.private
    ORDER BY p.id, ph.sort_order ASC`;
  const sorted = [...rows].sort((a, b) => score(b) - score(a));
  return sorted
    .map((r) => (/^https:\/\//i.test(r.file_name) ? r.file_name : safeStoredName(r.file_name)))
    .filter((n): n is string => !!n)
    .slice(0, 3);
}

function score(r: Record<string, unknown>): number {
  const top = r.top_until && new Date(String(r.top_until)).getTime() > Date.now() ? 2e13 : 0;
  const featured = r.featured ? 1e13 : 0;
  return top + featured + new Date(String(r.created_at ?? 0)).getTime() / 1000;
}

let markPromise: Promise<Buffer | null> | undefined;
/** The gold spade from the brand kit, wherever the build put the public folder. */
function brandMark(): Promise<Buffer | null> {
  markPromise ??= (async () => {
    const rel = path.join("brand", "trump-curves-mark.png");
    for (const dir of ["dist/client", ".output/public", "public"]) {
      try {
        return await fs.readFile(path.join(process.cwd(), dir, rel));
      } catch {
        /* next */
      }
    }
    return null;
  })();
  return markPromise;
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

export async function inviteJpeg(): Promise<Buffer | null> {
  if (!dbAvailable()) return null;
  const covers = await collageCovers();
  if (!covers.length) return null;
  return cached(`invite:${covers.join(",")}`, async () => {
    const sharp = await loadSharp();
    if (!sharp) return null;
    // As many panels as there are distinct profiles (1–3): never pad the
    // collage by repeating the same face, which is what looked cheap before.
    const sources = (await Promise.all(covers.map(loadCover))).filter((b): b is Buffer => !!b);
    if (!sources.length) return null;
    const count = Math.min(sources.length, 3);
    const panelW = Math.round(I_W / count);
    const panels = await Promise.all(
      sources
        .slice(0, count)
        .map((src) =>
          sharp(src)
            .rotate()
            .resize(panelW, I_H, { fit: "cover", position: "attention" })
            .modulate({ brightness: 0.94 })
            .toBuffer(),
        ),
    );
    const layers: { input: Buffer; left?: number; top?: number }[] = panels.map((input, i) => ({
      input,
      left: i * panelW,
      top: 0,
    }));
    layers.push({ input: fade(I_W, I_H, 0.5, 0.82) }, { input: frame(count) });
    const mark = await brandMark();
    if (mark) {
      const size = 168;
      layers.push({
        input: await sharp(mark).resize(size, size).toBuffer(),
        left: Math.round((I_W - size) / 2),
        top: I_H - size - 30,
      });
    }
    return sharp({
      create: { width: I_W, height: I_H, channels: 3, background: "#090807" },
    })
      .composite(layers)
      .jpeg({ quality: 86, mozjpeg: true })
      .toBuffer();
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
    if (SHARE_INVITE_PATH.test(pathname)) {
      const jpg = await inviteJpeg();
      return jpg ? jpegResponse(jpg) : notFound();
    }
    // Bespoke branded picture for a system card (gift, privacy, premium…).
    if (TOPIC_CARD_PATH.test(pathname)) return await serveTopicCard(pathname);
  } catch (e) {
    console.warn("[share] card failed:", (e as Error).message);
  }
  return notFound();
}
