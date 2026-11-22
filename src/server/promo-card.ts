import { loadSharp } from "./uploads";
import { BRAND_LOGO_PNG_BASE64 } from "./brand-logo.data";
import { BRAND_MARK_HQ_PNG_BASE64 } from "./brand-mark-hq.data";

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
// composites onto any poster with no visible box. Cached per width.
type Sharp = NonNullable<Awaited<ReturnType<typeof loadSharp>>>;
const keyedLogos = new Map<number, Promise<Buffer | null>>();
function brandLogo(sharp: Sharp, width = LOGO_W): Promise<Buffer | null> {
  let hit = keyedLogos.get(width);
  if (!hit) {
    hit = (async () => {
      try {
        const base = sharp(logoPng).resize({ width });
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
    keyedLogos.set(width, hit);
  }
  return hit;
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
    headline: "ВЫБЕРИ СВОЮ",
    sub: ["Анкеты с настоящими фото.", "Листай прямо в Telegram."],
  },
  premium: {
    gold: "#d8c38a",
    glow: "#2d2512",
    motif:
      `<path d="M-60 -22 L-30 -58 L30 -58 L60 -22 L0 64 Z"/>` +
      `<path d="M-60 -22 H60"/><path d="M-30 -58 L0 -22 L30 -58"/><path d="M0 -22 V64"/>` +
      `<path d="M-30 -22 L0 64 L30 -22"/>`,
    headline: "ЗАКРЫТЫЙ КАТАЛОГ",
    sub: ["Те, кого нет в открытом доступе.", "Вход только для своих."],
  },
  evening: {
    gold: "#d9a441",
    glow: "#2c2113",
    motif:
      `<path d="M34 -60 A66 66 0 1 0 34 70 A52 52 0 1 1 34 -60 Z"/>` +
      `<path d="M58 -30 l6 15 15 6 -15 6 -6 15 -6 -15 -15 -6 15 -6 z" fill="currentColor" stroke="none"/>`,
    headline: "ВЕЧЕР ПОД КЛЮЧ",
    sub: ["Одна фраза — и консьерж", "соберёт всё за вас."],
  },
  privacy: {
    gold: "#cdbf9a",
    glow: "#24231c",
    motif:
      `<path d="M0 -66 L58 -42 V6 C58 46 32 64 0 74 C-32 64 -58 46 -58 6 V-42 Z"/>` +
      `<path d="M-16 6 a16 16 0 1 1 32 0 v4 h-32 Z"/>` +
      `<rect x="-22" y="10" width="44" height="34" rx="6"/>` +
      `<circle cx="0" cy="24" r="5" fill="currentColor" stroke="none"/><path d="M0 24 V34"/>`,
    headline: "НИКТО НЕ УЗНАЕТ",
    sub: ["Без звонков, без имён, без следов.", "Только вы и Telegram."],
  },
  today: {
    gold: "#d7a98a",
    glow: "#2a2016",
    motif:
      `<path d="M0 -66 l10 24 24 10 -24 10 -10 24 -10 -24 -24 -10 24 -10 z" fill="currentColor" stroke="none"/>` +
      `<path d="M-64 30 l5 12 12 5 -12 5 -5 12 -5 -12 -12 -5 12 -5 z" fill="currentColor" stroke="none"/>` +
      `<path d="M64 30 l5 12 12 5 -12 5 -5 12 -5 -12 -12 -5 12 -5 z" fill="currentColor" stroke="none"/>`,
    headline: "СВОБОДНЫ СЕГОДНЯ",
    sub: ["Не ждите выходных.", "Встреча возможна уже этим вечером."],
  },
  elite: {
    gold: "#e0c878",
    glow: "#2e2614",
    // A crown.
    motif:
      `<path d="M-64 42 L-74 -40 L-34 -6 L0 -54 L34 -6 L74 -40 L64 42 Z"/>` +
      `<path d="M-64 42 H64"/>` +
      `<circle cx="-74" cy="-40" r="6" fill="currentColor" stroke="none"/>` +
      `<circle cx="0" cy="-54" r="6" fill="currentColor" stroke="none"/>` +
      `<circle cx="74" cy="-40" r="6" fill="currentColor" stroke="none"/>`,
    headline: "УРОВЕНЬ — ЭЛИТА",
    sub: ["Спутницы, с которыми не стыдно", "появиться где угодно."],
  },
  travel: {
    gold: "#d6b06a",
    glow: "#281f12",
    // A globe with meridians.
    motif:
      `<circle r="56"/>` +
      `<ellipse rx="56" ry="21"/>` +
      `<ellipse rx="22" ry="56"/>` +
      `<path d="M0 -56 V56 M-56 0 H56"/>`,
    headline: "ЛЕТИМ ВМЕСТЕ?",
    sub: ["Дубай, Москва и не только:", "спутница для любой поездки."],
  },
  verified: {
    gold: "#cdbf9a",
    glow: "#24231c",
    // A seal with a checkmark.
    motif: `<circle r="54"/>` + `<circle r="40"/>` + `<path d="M-20 2 L-6 18 L24 -16"/>`,
    headline: "ФОТО = РЕАЛЬНОСТЬ",
    sub: ["Настоящие фото и подтверждение", "вживую. Без подделок."],
  },
  concierge: {
    gold: "#d9a441",
    glow: "#2c2113",
    // A service bell.
    motif:
      `<path d="M-46 36 C-46 -8 -24 -32 0 -32 C24 -32 46 -8 46 36 Z"/>` +
      `<path d="M-56 36 H56"/>` +
      `<circle cx="0" cy="-38" r="7" fill="currentColor" stroke="none"/>` +
      `<path d="M-10 46 a10 10 0 0 0 20 0"/>`,
    headline: "ПРОСТО СКАЖИТЕ",
    sub: ["Ресторан, трансфер, спутница —", "консьерж решит всё сам."],
  },
  gift: {
    gold: "#d7a98a",
    glow: "#2a2016",
    // A gift box with a bow.
    motif:
      `<rect x="-58" y="-14" width="116" height="68" rx="6"/>` +
      `<path d="M-58 10 H58"/><path d="M0 -14 V54"/>` +
      `<path d="M0 -14 C-14 -44 -52 -42 -32 -14 M0 -14 C14 -44 52 -42 32 -14"/>`,
    headline: "ПОДАРОК БЕЗ ИМЕНИ",
    sub: ["Доступ в закрытый каталог для друга.", "Он не узнает, от кого."],
  },
  vip: {
    gold: "#e0c878",
    glow: "#2e2614",
    // A medal: star in a ring with ribbons.
    motif:
      `<path d="M-18 -8 L-32 -50 M18 -8 L32 -50"/>` +
      `<circle cx="0" cy="18" r="36"/>` +
      `<path d="M0 -4 l9 19 21 3 -15 15 4 21 -19 -10 -19 10 4 -21 -15 -15 21 -3 z" fill="currentColor" stroke="none"/>`,
    headline: "ТОЛЬКО ДЛЯ VIP",
    sub: ["Особый вечер по высшему разряду.", "Первому запросу — особое внимание."],
  },
};

export const PROMO_CARD_KEYS = Object.keys(POSTERS);

const NOTEXT = ", cinematic, ultra premium, portrait orientation, no text, no watermark, no logo";

/** Prompts for the AI-generated promo background per poster (tasteful, SFW). */
export const PROMO_GEN_PROMPT: Record<string, string> = {
  girls:
    "Elegant glamorous woman in a luxurious evening gown at an upscale rooftop lounge at night, " +
    "editorial high-fashion photography, golden and black palette, soft bokeh city lights, tasteful" +
    NOTEXT,
  premium:
    "Opulent private members club interior, black marble and gold accents, champagne on a table, " +
    "dramatic moody lighting, ultra luxury" +
    NOTEXT,
  evening:
    "Romantic fine-dining table for two at a Michelin-style restaurant, candlelight, panoramic night " +
    "city skyline through the window, warm luxury mood" +
    NOTEXT,
  privacy:
    "Interior of a luxury black limousine at night, soft ambient lighting, blurred city lights through " +
    "the tinted window, sleek and discreet" +
    NOTEXT,
  today:
    "Dubai skyline with Burj Khalifa at golden hour next to a Moscow luxury cityscape, premium lifestyle" +
    NOTEXT,
  elite:
    "Elegant woman in a couture gown on a red carpet at a luxury gala, paparazzi bokeh, glamorous, " +
    "golden hour, high-end editorial" +
    NOTEXT,
  travel:
    "Stylish woman with a designer suitcase beside a private jet on a sunny tarmac, luxury travel, " +
    "cinematic, premium lifestyle" +
    NOTEXT,
  verified:
    "Close-up of an elegant woman holding a glass of champagne in a chic apartment, natural soft light, " +
    "authentic candid luxury portrait" +
    NOTEXT,
  concierge:
    "Luxury hotel suite with a city view, champagne and roses on the table, warm ambient evening light, " +
    "refined and inviting" +
    NOTEXT,
  gift:
    "An elegant black gift box with a gold ribbon on dark marble, soft spotlight, luxurious and mysterious" +
    NOTEXT,
  vip:
    "Opulent VIP lounge with champagne tower, gold and black decor, glamorous nightlife, cinematic luxury" +
    NOTEXT,
};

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

/** A dark editorial wash at the bottom with a small gold «TRUMP CURVES · 18+»
 *  line — the only mark on the picture: no logo, no symbol. The selling text
 *  is the caption. Same look as the inline posters (public/promo). */
function photoFooter(): string {
  const x = 76;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0.6" stop-color="#07060a" stop-opacity="0"/>` +
    `<stop offset="1" stop-color="#07060a" stop-opacity="0.85"/></linearGradient></defs>` +
    `<rect width="${W}" height="${H}" fill="url(#b)"/>` +
    `<rect x="${x}" y="${H - 112}" width="${W - 2 * x}" height="1" fill="#d4b46a" fill-opacity="0.35"/>` +
    `<text x="${x}" y="${H - 66}" font-family="${serif}" font-size="26" letter-spacing="9" ` +
    `fill="#d4b46a">TRUMP CURVES</text>` +
    `<text x="${W - x}" y="${H - 66}" text-anchor="end" font-family="${serif}" font-size="24" ` +
    `letter-spacing="2" fill="#d4b46a" fill-opacity="0.85">18+</text></svg>`
  );
}

// The gold brand mark as a semi-transparent watermark, cached per width. Its
// own alpha is scaled down so the picture and any face stay visible beneath it.
const markPng = Buffer.from(BRAND_MARK_HQ_PNG_BASE64, "base64");
/** Height over width of the watermark source. */
const MARK_RATIO = 560 / 620;
const watermarks = new Map<string, Promise<Buffer | null>>();
function brandWatermark(sharp: Sharp, width: number, opacity: number): Promise<Buffer | null> {
  const key = `${width}:${opacity}`;
  let hit = watermarks.get(key);
  if (!hit) {
    hit = (async () => {
      try {
        // Alpha is scaled pixel by pixel: linear() on a lone alpha channel
        // left the mark fully opaque. The soft glow is dropped so it doesn't
        // read as a grey haze over the photo.
        const { data, info } = await sharp(markPng)
          .resize({ width, kernel: "lanczos3" })
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        for (let i = 3; i < data.length; i += 4)
          data[i] = data[i] < 110 ? 0 : Math.round(data[i] * opacity);
        return await sharp(data, { raw: info }).png().toBuffer();
      } catch (e) {
        console.warn("[promo-card] watermark failed:", (e as Error).message);
        return null;
      }
    })();
    watermarks.set(key, hit);
  }
  return hit;
}

/**
 * Brand a real (or AI-generated) photo like the best competitors do: the photo
 * is the hero, filling the frame, with the gold brand mark as a semi-transparent
 * watermark (centred, hard to crop out) and a quiet «TRUMP CURVES · 18+» line at
 * the bottom — no frame, no headline baked in. The selling copy is the message
 * caption (see src/bot/channel-posts.ts). Null when sharp is missing or the
 * photo can't be read.
 */
export async function photoPoster(photo: Buffer): Promise<Buffer | null> {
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
  try {
    // A large see-through spade across the photo, centred: brand presence that
    // is hard to crop out, with the photo showing through it.
    const markW = Math.round(W * 0.9);
    const mark = await brandWatermark(sharp, markW, 0.4);
    const layers: { input: Buffer; top?: number; left?: number }[] = [];
    if (mark)
      layers.push({
        input: mark,
        top: Math.round((H - markW * MARK_RATIO) / 2),
        left: Math.round((W - markW) / 2),
      });
    layers.push({ input: Buffer.from(photoFooter()) });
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
