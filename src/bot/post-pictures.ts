import { promises as fs } from "node:fs";
import path from "node:path";
import type { InlineKeyboardButton } from "grammy/types";
import { listPhotos, listProfiles } from "@/server/db";
import { UPLOAD_DIR } from "@/server/uploads";
import type { ChannelPost as Post, PostButton as Btn } from "@/lib/channel-post-copy";

// Pictures and buttons for channel posts, shared by «📣 Посты для канала» and
// the AI employee's autopilot (src/bot/ai-content-run.ts).

/** A guest-facing button → a URL into the bot (Mini App section or a start param). */
export function postMarkup(
  botUsername: string,
  post: Post,
): { inline_keyboard: InlineKeyboardButton[][] } {
  const url = (b: Btn) =>
    "app" in b
      ? `https://t.me/${botUsername}?startapp=${b.app}`
      : `https://t.me/${botUsername}?start=${b.start}`;
  return {
    inline_keyboard: post.buttons.map((row) => row.map((b) => ({ text: b.text, url: url(b) }))),
  };
}

/** Read a photo's bytes, whether it is a remote URL or an uploaded file. */
export async function loadPhotoBytes(fileName: string): Promise<Buffer | null> {
  try {
    if (/^https:\/\//i.test(fileName)) {
      const res = await fetch(fileName, { signal: AbortSignal.timeout(20_000) });
      return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
    }
    return await fs.readFile(path.join(UPLOAD_DIR, path.basename(fileName)));
  } catch {
    return null;
  }
}

/** The cover bytes of a published profile, skipping one id (for «другая анкета»). */
export async function catalogueCover(
  excludeId?: string,
): Promise<{ bytes: Buffer; name: string; id: string } | null> {
  const published = (await listProfiles({ onlyPublished: true }).catch(() => [])).filter(
    (p) => !p.private && p.id !== excludeId,
  );
  // Deterministic rotation so «другая анкета» keeps moving through the catalogue.
  for (const p of published) {
    const [cover] = await listPhotos(p.id).catch(() => []);
    if (!cover) continue;
    const bytes = await loadPhotoBytes(cover.file_name);
    if (bytes) return { bytes, name: p.name, id: p.id };
  }
  return null;
}

/** The static inline poster for a key, fetched from the site; null on any failure. */
export async function readyPicture(webAppUrl: string, key: string): Promise<Buffer | null> {
  if (!/^https:\/\//.test(webAppUrl)) return null;
  try {
    const res = await fetch(`${webAppUrl.replace(/\/+$/, "")}/promo/${key}.jpg`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/** A random published cover (so autopilot posts do not repeat one face). */
export async function randomCover(): Promise<Buffer | null> {
  const published = (await listProfiles({ onlyPublished: true }).catch(() => [])).filter(
    (p) => !p.private,
  );
  for (let i = 0; i < 4 && published.length; i++) {
    const p = published.splice(Math.floor(Math.random() * published.length), 1)[0];
    const [cover] = await listPhotos(p.id).catch(() => []);
    if (!cover) continue;
    const bytes = await loadPhotoBytes(cover.file_name);
    if (bytes) return bytes;
  }
  return null;
}

/**
 * The picture for an AI post: a real profile cover in the brand frame first
 * (it sells better than a text card), then the static poster, then the drawn card.
 */
export async function aiPostPicture(webAppUrl: string, base: string): Promise<Buffer | null> {
  const { photoPoster, promoCardJpeg } = await import("@/server/promo-card");
  const cover = await randomCover();
  const framed = cover && (await photoPoster(cover).catch(() => null));
  if (framed) return framed;
  return (await readyPicture(webAppUrl, base)) ?? (await promoCardJpeg(base));
}
