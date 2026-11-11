import { loadSharp } from "./uploads";

// A bespoke branded picture for each system card the bot shows inline
// (@bot in any chat, see src/bot/inline.ts): dark background, gold spade,
// a meaning-specific gold emblem and the card's title — our style, one image
// per message, never a model's photo over an unrelated caption and never a
// bare logo. Served at /share/card/<topic>.jpg and rendered from SVG by sharp.

export const TOPIC_CARD_PATH = /^\/share\/card\/([a-z]{3,20})\.jpg$/;

const W = 1200;
const H = 630;
const GOLD = "#c9a24a";
const INK = "#0b0a09";

/** The gold brand spade, drawn (no file read), placed near the top. */
const spade = (cx: number, cy: number, s: number) =>
  `<g transform="translate(${cx},${cy}) scale(${s})" fill="${GOLD}">` +
  `<path d="M0 -34 C-20 -10 -40 -2 -40 16 C-40 30 -28 38 -16 34 C-13 33 -10 31 -8 28 ` +
  `C-10 40 -15 46 -22 50 L22 50 C15 46 10 40 8 28 C10 31 13 33 16 34 C28 38 40 30 40 16 ` +
  `C40 -2 20 -10 0 -34 Z"/></g>`;

// Each emblem is centred on (0,0), gold line-art, ~140px tall.
const EMBLEM: Record<string, string> = {
  cities:
    `<rect x="-72" y="-8" width="30" height="66" rx="3"/>` +
    `<rect x="-34" y="-46" width="32" height="104" rx="3"/>` +
    `<rect x="6" y="-24" width="30" height="82" rx="3"/>` +
    `<rect x="44" y="4" width="28" height="54" rx="3"/>`,
  premium:
    `<path d="M-46 -18 L-22 -48 L22 -48 L46 -18 L0 56 Z"/>` +
    `<path d="M-46 -18 H46"/><path d="M-22 -48 L0 -18 L22 -48"/><path d="M0 -18 V56"/>`,
  gift:
    `<rect x="-56" y="-16" width="112" height="70" rx="5"/>` +
    `<path d="M-56 8 H56"/><path d="M0 -16 V54"/>` +
    `<path d="M0 -16 C-12 -42 -48 -40 -30 -16 M0 -16 C12 -42 48 -40 30 -16"/>`,
  status:
    `<circle cx="0" cy="22" r="34"/>` +
    `<path d="M-16 -10 L-30 -48 M16 -10 L30 -48"/>` +
    `<path d="M0 6 l6 13 14 2 -10 10 2 14 -12 -7 -12 7 2 -14 -10 -10 14 -2 z" fill="${GOLD}" stroke="none"/>`,
  evening: `<path d="M26 -48 A54 54 0 1 0 26 56 A42 42 0 1 1 26 -48 Z"/>`,
  check:
    `<path d="M0 -52 L50 -33 V6 C50 42 27 56 0 64 C-27 56 -50 42 -50 6 V-33 Z"/>` +
    `<path d="M-22 4 L-6 21 L26 -17"/>`,
  join:
    `<rect x="-56" y="-16" width="112" height="68" rx="7"/>` +
    `<path d="M-20 -16 V-28 a8 8 0 0 1 8 -8 h24 a8 8 0 0 1 8 8 V-16"/>` +
    `<path d="M-56 12 H56"/>`,
  services:
    `<path d="M-46 -46 C-46 -14 -20 -14 -20 -46 Z"/><path d="M-33 -14 V42 M-50 48 H-16"/>` +
    `<path d="M20 -46 C20 -14 46 -14 46 -46 Z"/><path d="M33 -14 V42 M16 48 H50"/>`,
  match:
    `<circle r="50"/><circle r="30"/><circle r="9"/>` +
    `<path d="M24 -24 L62 -62 M62 -62 H46 M62 -62 V-46"/>`,
  faq:
    `<path d="M-56 -42 H56 a9 9 0 0 1 9 9 V20 a9 9 0 0 1 -9 9 H-8 L-30 54 V29 H-56 ` +
    `a9 9 0 0 1 -9 -9 V-33 a9 9 0 0 1 9 -9 Z"/>` +
    `<path d="M-16 -16 a16 16 0 1 1 22 15 c-6 3 -6 6 -6 12" fill="none"/><circle cx="0" cy="20" r="3.5" fill="${GOLD}" stroke="none"/>`,
  guarantee:
    `<rect x="-40" y="-6" width="80" height="62" rx="9"/>` +
    `<path d="M-25 -6 V-25 a25 25 0 0 1 50 0 V-6"/>` +
    `<circle cx="0" cy="22" r="7"/><path d="M0 22 V38"/>`,
};

const TITLE: Record<string, string> = {
  cities: "Анкеты по городам",
  premium: "Закрытый каталог",
  gift: "Подарить доступ",
  status: "Ваш статус в клубе",
  evening: "Вечер под ключ",
  check: "Проверка подлинности",
  join: "Для моделей и агентств",
  services: "Услуги консьержа",
  match: "Подбор под ваш вкус",
  faq: "Как это работает",
  guarantee: "Приватность и защита",
};

export const TOPIC_CARD_KEYS = Object.keys(EMBLEM);

function svgFor(topic: string): string {
  const emblem = EMBLEM[topic];
  const title = TITLE[topic];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs><radialGradient id="glow" cx="0.5" cy="0.32" r="0.55">` +
    `<stop offset="0" stop-color="#2a2114" stop-opacity="0.9"/>` +
    `<stop offset="1" stop-color="${INK}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="${W}" height="${H}" fill="${INK}"/>` +
    `<rect width="${W}" height="${H}" fill="url(#glow)"/>` +
    `<rect x="16" y="16" width="${W - 32}" height="${H - 32}" rx="22" fill="none" ` +
    `stroke="${GOLD}" stroke-opacity="0.7" stroke-width="2.5"/>` +
    `<rect x="28" y="28" width="${W - 56}" height="${H - 56}" rx="16" fill="none" ` +
    `stroke="${GOLD}" stroke-opacity="0.22" stroke-width="1"/>` +
    spade(W / 2, 108, 0.82) +
    `<g transform="translate(${W / 2},282) scale(1.18)" fill="none" stroke="${GOLD}" stroke-width="4.4" ` +
    `stroke-linecap="round" stroke-linejoin="round">${emblem}</g>` +
    // A short gold rule between the emblem and the title, like the site's cards.
    `<rect x="${W / 2 - 46}" y="408" width="92" height="2" rx="1" fill="${GOLD}" fill-opacity="0.75"/>` +
    `<text x="${W / 2}" y="470" text-anchor="middle" font-family="'DejaVu Serif','Georgia','Times New Roman',serif" ` +
    `font-size="56" font-weight="600" fill="#efe2bf">${title}</text>` +
    `<text x="${W / 2}" y="558" text-anchor="middle" font-family="'DejaVu Serif','Georgia',serif" ` +
    `font-size="23" letter-spacing="8" fill="${GOLD}" fill-opacity="0.8">TRUMP CURVES</text>` +
    `</svg>`
  );
}

const cache = new Map<string, { at: number; jpg: Buffer }>();
const CACHE_MS = 60 * 60_000;

async function topicCardJpeg(topic: string): Promise<Buffer | null> {
  if (!EMBLEM[topic]) return null;
  const hit = cache.get(topic);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.jpg;
  const sharp = await loadSharp();
  if (!sharp) return null;
  const jpg = await sharp(Buffer.from(svgFor(topic)))
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
  cache.set(topic, { at: Date.now(), jpg });
  return jpg;
}

export async function serveTopicCard(pathname: string): Promise<Response> {
  const m = TOPIC_CARD_PATH.exec(pathname);
  const notFound = () =>
    new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  if (!m) return notFound();
  try {
    const jpg = await topicCardJpeg(m[1]);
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
    console.warn("[topic-card] failed:", (e as Error).message);
    return notFound();
  }
}
