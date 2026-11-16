import { loadSharp } from "./uploads";
import { BRAND_LOGO_PNG_BASE64 } from "./brand-logo.data";

// Ready-made, on-brand promo posters for the agency's Telegram channels. Each
// is a tall portrait image: a dark luxe ground, the real Trump Curves gold logo
// (the spade with the curves, the «Trump Curves» wordmark and tagline) cleanly
// placed at the top, a poster-specific gold motif, a serif headline and a short
// subline. One image per message, our style, our own logo on every one.
// Rendered from SVG by sharp with the real logo composited in, and served at
// /share/promo/<key>.jpg; the bot also uploads the bytes straight into a
// channel post (see src/bot/channel-posts.ts).

export const PROMO_CARD_PATH = /^\/share\/promo\/([a-z]{3,20})\.jpg$/;

const W = 1080;
const H = 1350;
const INK = "#0b0a09";
const CREAM = "#efe2bf";

/** Logo lock-up: width on the poster and where its top sits. */
const LOGO_W = 660;
const LOGO_TOP = 76;

const logoPng = Buffer.from(BRAND_LOGO_PNG_BASE64, "base64");

// The logo PNG is gold on near-black. Keying its own luminance as the alpha
// channel drops the background to transparent while keeping the 3-D gold, so it
// composites onto any poster with no visible box. Cached per sharp instance.
let keyedLogo: Promise<Buffer | null> | null = null;
function brandLogo(
  sharp: NonNullable<Awaited<ReturnType<typeof loadSharp>>>,
): Promise<Buffer | null> {
  if (!keyedLogo) {
    keyedLogo = (async () => {
      try {
        const base = sharp(logoPng).resize({ width: LOGO_W });
        const [rgb, alpha] = await Promise.all([
          base.clone().removeAlpha().toBuffer(),
          base.clone().greyscale().linear(1.6, -10).toBuffer(),
        ]);
        return await sharp(rgb).joinChannel(alpha).png().toBuffer();
      } catch (e) {
        console.warn("[promo-card] logo keying failed:", (e as Error).message);
        return null;
      }
    })();
  }
  return keyedLogo;
}

type Poster = {
  /** Accent gold for this poster — a different temperature on each. */
  gold: string;
  /** Soft glow colour behind the mark. */
  glow: string;
  /** Centred gold line-art, ~square, drawn at (W/2, 720). */
  motif: string;
  /** One short, upper-case serif line. */
  headline: string;
  /** One or two quiet lines under it. */
  sub: string[];
};

/** Line-art motifs, centred on (0,0), ~160px tall, stroked in the poster gold. */
const POSTERS: Record<string, Poster> = {
  girls: {
    gold: "#c9a24a",
    glow: "#2a2114",
    // An elegant almond/leaf emblem with a jewel at its heart — refined and
    // feminine, never a face.
    motif:
      `<path d="M0 -62 C42 -34 42 34 0 62 C-42 34 -42 -34 0 -62 Z"/>` +
      `<path d="M0 -34 C22 -18 22 18 0 34 C-22 18 -22 -18 0 -34 Z"/>` +
      `<circle r="6" fill="currentColor" stroke="none"/>`,
    headline: "ЖИВЫЕ АНКЕТЫ",
    sub: ["Настоящие фото. Свободны сегодня.", "Всё анонимно и прямо в Telegram."],
  },
  premium: {
    gold: "#d8c38a",
    glow: "#2d2512",
    motif:
      `<path d="M-60 -22 L-30 -58 L30 -58 L60 -22 L0 64 Z"/>` +
      `<path d="M-60 -22 H60"/><path d="M-30 -58 L0 -22 L30 -58"/><path d="M0 -22 V64"/>` +
      `<path d="M-30 -22 L0 64 L30 -22"/>`,
    headline: "ЗАКРЫТЫЙ КАТАЛОГ",
    sub: ["ТОП-модели и медийные лица,", "которых нет в открытом доступе."],
  },
  evening: {
    gold: "#d9a441",
    glow: "#2c2113",
    motif:
      `<path d="M34 -60 A66 66 0 1 0 34 70 A52 52 0 1 1 34 -60 Z"/>` +
      `<path d="M58 -30 l6 15 15 6 -15 6 -6 15 -6 -15 -15 -6 15 -6 z" fill="currentColor" stroke="none"/>`,
    headline: "ВЕЧЕР ПОД КЛЮЧ",
    sub: ["Спутница, ресторан, поездка —", "консьерж соберёт всё сам."],
  },
  privacy: {
    gold: "#cdbf9a",
    glow: "#24231c",
    motif:
      `<path d="M0 -66 L58 -42 V6 C58 46 32 64 0 74 C-32 64 -58 46 -58 6 V-42 Z"/>` +
      `<path d="M-16 6 a16 16 0 1 1 32 0 v4 h-32 Z"/>` +
      `<rect x="-22" y="10" width="44" height="34" rx="6"/>` +
      `<circle cx="0" cy="24" r="5" fill="currentColor" stroke="none"/><path d="M0 24 V34"/>`,
    headline: "ПОЛНАЯ АНОНИМНОСТЬ",
    sub: ["Без звонков и лишних вопросов.", "Конфиденциальность прежде всего."],
  },
  today: {
    gold: "#d7a98a",
    glow: "#2a2016",
    motif:
      `<path d="M0 -66 l10 24 24 10 -24 10 -10 24 -10 -24 -24 -10 24 -10 z" fill="currentColor" stroke="none"/>` +
      `<path d="M-64 30 l5 12 12 5 -12 5 -5 12 -5 -12 -12 -5 12 -5 z" fill="currentColor" stroke="none"/>` +
      `<path d="M64 30 l5 12 12 5 -12 5 -5 12 -5 -12 -12 -5 12 -5 z" fill="currentColor" stroke="none"/>`,
    headline: "СВОБОДНЫ СЕГОДНЯ",
    sub: ["Выберите спутницу на вечер", "за минуту, прямо в Telegram."],
  },
};

export const PROMO_CARD_KEYS = Object.keys(POSTERS);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const serif = "'DejaVu Serif','Georgia','Times New Roman',serif";

/** Shrink the headline so the longest lines never touch the gold frame. */
function headlineSize(text: string): number {
  const n = text.length;
  // Fit within ~900px of inner width for this bold serif at letter-spacing 2.
  const fit = (900 - (n - 1) * 2) / (n * 0.86);
  return Math.max(52, Math.min(82, Math.round(fit)));
}

function svgFor(key: string): string {
  const p = POSTERS[key];
  const gold = p.gold;
  const hSize = headlineSize(p.headline);
  const subY = 992;
  const subs = p.sub
    .slice(0, 2)
    .map(
      (line, i) =>
        `<text x="${W / 2}" y="${subY + i * 48}" text-anchor="middle" font-family="${serif}" ` +
        `font-size="34" fill="${CREAM}" fill-opacity="0.82">${esc(line)}</text>`,
    )
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs><radialGradient id="g" cx="0.5" cy="0.4" r="0.6">` +
    `<stop offset="0" stop-color="${p.glow}" stop-opacity="0.95"/>` +
    `<stop offset="1" stop-color="${INK}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="${W}" height="${H}" fill="${INK}"/>` +
    `<rect width="${W}" height="${H}" fill="url(#g)"/>` +
    // Gold double frame.
    `<rect x="26" y="26" width="${W - 52}" height="${H - 52}" rx="26" fill="none" ` +
    `stroke="${gold}" stroke-opacity="0.72" stroke-width="2.6"/>` +
    `<rect x="40" y="40" width="${W - 80}" height="${H - 80}" rx="18" fill="none" ` +
    `stroke="${gold}" stroke-opacity="0.22" stroke-width="1"/>` +
    // The real logo lock-up is composited over this top band (see promoCardJpeg).
    // Poster motif.
    `<g transform="translate(${W / 2},680)" fill="none" stroke="${gold}" stroke-width="5" ` +
    `stroke-linecap="round" stroke-linejoin="round" color="${gold}">${p.motif}</g>` +
    // Gold rule, headline, subline.
    `<rect x="${W / 2 - 60}" y="812" width="120" height="2.5" rx="1.25" fill="${gold}" fill-opacity="0.8"/>` +
    `<text x="${W / 2}" y="912" text-anchor="middle" font-family="${serif}" ` +
    `font-size="${hSize}" font-weight="700" letter-spacing="2" fill="${CREAM}">${esc(p.headline)}</text>` +
    subs +
    // 18+ badge, discreet, bottom centre.
    `<text x="${W / 2}" y="${H - 70}" text-anchor="middle" font-family="${serif}" ` +
    `font-size="26" letter-spacing="3" fill="${gold}" fill-opacity="0.7">18+</text>` +
    `</svg>`
  );
}

const cache = new Map<string, { at: number; jpg: Buffer }>();
const CACHE_MS = 60 * 60_000;

/** The poster JPEG for a key, cached; null for an unknown key or no sharp. */
export async function promoCardJpeg(key: string): Promise<Buffer | null> {
  if (!POSTERS[key]) return null;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.jpg;
  const sharp = await loadSharp();
  if (!sharp) return null;
  const logo = await brandLogo(sharp);
  const base = sharp(Buffer.from(svgFor(key)));
  if (logo) base.composite([{ input: logo, top: LOGO_TOP, left: Math.round((W - LOGO_W) / 2) }]);
  const jpg = await base.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  cache.set(key, { at: Date.now(), jpg });
  return jpg;
}

/** The gold accent for a poster key, so a photo poster matches its template. */
export const posterGold = (key: string): string => POSTERS[key]?.gold ?? "#d8c38a";

/** Headline, subline and accent for a poster key (for branding a photo). */
export function posterText(key: string): { headline: string; sub: string[]; gold: string } | null {
  const p = POSTERS[key];
  return p ? { headline: p.headline, sub: p.sub, gold: p.gold } : null;
}

/** Overlay drawn over a photo: luxe scrims, gold frame, headline band, 18+. */
function photoOverlaySvg(headline: string, sub: string[], gold: string): string {
  const hSize = headlineSize(headline);
  const subs = sub
    .slice(0, 2)
    .map(
      (line, i) =>
        `<text x="${W / 2}" y="${1196 + i * 46}" text-anchor="middle" font-family="${serif}" ` +
        `font-size="33" fill="${CREAM}" fill-opacity="0.9">${esc(line)}</text>`,
    )
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs>` +
    `<linearGradient id="top" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="#000" stop-opacity="0.78"/>` +
    `<stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>` +
    `<linearGradient id="bot" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="#000" stop-opacity="0"/>` +
    `<stop offset="0.5" stop-color="#000" stop-opacity="0.6"/>` +
    `<stop offset="1" stop-color="#000" stop-opacity="0.92"/></linearGradient></defs>` +
    // A faint overall darken for mood and legibility, then the two scrims.
    `<rect width="${W}" height="${H}" fill="#000" fill-opacity="0.14"/>` +
    `<rect width="${W}" height="460" fill="url(#top)"/>` +
    `<rect y="${H - 620}" width="${W}" height="620" fill="url(#bot)"/>` +
    // Gold double frame.
    `<rect x="26" y="26" width="${W - 52}" height="${H - 52}" rx="26" fill="none" ` +
    `stroke="${gold}" stroke-opacity="0.85" stroke-width="2.6"/>` +
    `<rect x="40" y="40" width="${W - 80}" height="${H - 80}" rx="18" fill="none" ` +
    `stroke="${gold}" stroke-opacity="0.3" stroke-width="1"/>` +
    // Gold rule, headline, subline, 18+.
    `<rect x="${W / 2 - 60}" y="1070" width="120" height="2.5" rx="1.25" fill="${gold}"/>` +
    `<text x="${W / 2}" y="1150" text-anchor="middle" font-family="${serif}" ` +
    `font-size="${hSize}" font-weight="700" letter-spacing="2" fill="#fff">${esc(headline)}</text>` +
    subs +
    `<text x="${W / 2}" y="${H - 66}" text-anchor="middle" font-family="${serif}" ` +
    `font-size="26" letter-spacing="3" fill="${gold}" fill-opacity="0.85">18+</text>` +
    `</svg>`
  );
}

/**
 * Brand a real (or AI-generated) photo into a channel poster: the photo fills
 * the frame under a luxe scrim, the real logo on top, a headline over a dark
 * base. Null when sharp is missing or the photo can't be read.
 */
export async function photoPoster(
  photo: Buffer,
  opts: { headline: string; sub?: string[]; gold?: string },
): Promise<Buffer | null> {
  const sharp = await loadSharp();
  if (!sharp) return null;
  let bg: Buffer;
  try {
    bg = await sharp(photo)
      .rotate() // honour EXIF orientation
      .resize({ width: W, height: H, fit: "cover", position: "attention" })
      .toBuffer();
  } catch (e) {
    console.warn("[promo-card] photo read failed:", (e as Error).message);
    return null;
  }
  const overlay = photoOverlaySvg(opts.headline, opts.sub ?? [], opts.gold ?? "#d8c38a");
  const logo = await brandLogo(sharp);
  const layers: { input: Buffer; top?: number; left?: number }[] = [
    { input: Buffer.from(overlay) },
  ];
  if (logo) layers.push({ input: logo, top: LOGO_TOP, left: Math.round((W - LOGO_W) / 2) });
  try {
    return await sharp(bg).composite(layers).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
  } catch (e) {
    console.warn("[promo-card] photo poster failed:", (e as Error).message);
    return null;
  }
}

export async function servePromoCard(pathname: string): Promise<Response> {
  const m = PROMO_CARD_PATH.exec(pathname);
  const notFound = () =>
    new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  if (!m) return notFound();
  try {
    const jpg = await promoCardJpeg(m[1]);
    if (!jpg) return notFound();
    return new Response(new Uint8Array(jpg), {
      status: 200,
      headers: {
        "content-type": "image/jpeg",
        "cache-control": "public, max-age=3600",
        "x-robots-tag": "noindex, noimageindex",
      },
    });
  } catch (e) {
    console.warn("[promo-card] failed:", (e as Error).message);
    return notFound();
  }
}
