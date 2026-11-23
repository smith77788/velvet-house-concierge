#!/usr/bin/env node
// Renders the pictures the bot shows in its inline menu (@bot in any chat):
//   public/promo/<key>.jpg (+ <key>-t.jpg)  — selling posters, 4:5
//   public/promo/card/<topic>.jpg           — system cards, 1.91:1
//
// Each one is a real photograph (city at night, champagne, a lounge, an
// airplane window…) with a dark editorial gradient, a short serif headline and
// a small «TRUMP CURVES · 18+» line, under a large semi-transparent spade. A guest
// who receives the post in a chat sees a magazine-style picture, not a template.
//
// The photos are public domain (CC0 via rawpixel, found through Openverse), so
// they can be used commercially without attribution. None shows a face: no
// real person is presented as a companion.
//
// The output is committed and served as static files, so the server renders
// nothing at run time. To change a picture, edit SOURCES/POSTERS/CARDS and run:
//   node scripts/render-promo-images.mjs
// It needs network access (to fetch the photos into .cache/promo-src) and the
// brand fonts installed for fontconfig (Noto Serif Display + Inter Tight from
// src/assets/fonts, converted to TTF into ~/.fonts), else a fallback serif is used.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CACHE = path.join(ROOT, ".cache/promo-src");
const OUT = path.join(ROOT, "public/promo");

const RP = "https://images.rawpixel.com/editor_1024/";
/** Public-domain photos (rawpixel CC0). Short name → URL. */
const SOURCES = {
  heels:
    RP +
    "cHJpdmF0ZS9zdGF0aWMvaW1hZ2Uvd2Vic2l0ZS8yMDIyLTA0L2xyL3B4NzQ1NjY0LWltYWdlLWt3dnY0bW1iLmpwZw.jpg",
  champagne:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvaXM5OTIzLWltYWdlLWt3eXM2Zmo3LmpwZw.jpg",
  goldHeels:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvcHg2MDIwNzMtaW1hZ2Uta3d2eG5jZGsuanBn.jpg",
  dubaiNight:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvd2s5NTk1OTkxNC1pbWFnZS1rcDZhajFpNC5qcGc.jpg",
  planeWindow:
    RP +
    "cHJpdmF0ZS9sci9pbWFnZXMvd2Vic2l0ZS8yMDIyLTA2L3Vwd2s2MTc2ODgyNC13aWtpbWVkaWEtaW1hZ2Uta293cWJqbmYuanBn.jpg",
  goldBokeh:
    RP +
    "cHJpdmF0ZS9zdGF0aWMvaW1hZ2Uvd2Vic2l0ZS8yMDIyLTA0L2xyL3B4MTM0MTkxNi1pbWFnZS1rd3Z3MG43ZC5qcGc.jpg",
  chandelier:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvYTAwNS1zY290dHctNDcuanBn.jpg",
  restaurant:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvYTAxOS1qYWt1YmstMDIyNy1mYW5jeS1yZXN0YXVyYW50LWludGVyaW9yLmpwZw.jpg",
  drinkBokeh:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvZnJlZXJhbmdlcGV4ZWxzMDE4OTMtaW1hZ2Uta3d5dDFyeHYuanBn.jpg",
  darkBokeh:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvZnJqaWxsd2VsbGluZ3RvbjAwNDgzLWltYWdlLWt3eXNtam5jLmpwZw.jpg",
  sparkle:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvZnJzdW5fd2ludGVyX2Rpc2NfaWNlLWltYWdlLWt5YmNsamdwLmpwZw.jpg",
  suiteView:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvbnMyMTEzNi1pbWFnZS1rd3Z5OWg0YS5qcGc.jpg",
  violetBokeh:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvcHgxMDMxMzQ1LWltYWdlLWt3dnk3aXVvLmpwZw.jpg",
  warmBokeh:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvcHgxMDQ0NzE4LWltYWdlLWt3dndmc3B3LmpwZw.jpg",
  nightBokeh:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvcHgxNDM3NDQxLWltYWdlLWt3eXE5MjJpLmpwZw.jpg",
  cityNight:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvdXB3azYxNzU1NTM4LXdpa2ltZWRpYS1pbWFnZS1rb3diZzlvYi5qcGc.jpg",
  goldWave:
    RP +
    "czNmcy1wcml2YXRlL3Jhd3BpeGVsX2ltYWdlcy93ZWJzaXRlX2NvbnRlbnQvbHIvdXB3azYxODIzNTE1LXdpa2ltZWRpYS1pbWFnZS1rb3didTdvcS5qcGc.jpg",
};

/**
 * Posters (keys match src/server/promo-card.ts and src/bot/channel-posts.ts).
 * `pos` is the crop anchor for sharp's cover fit; `dim` darkens a bright photo.
 */
const POSTERS = {
  girls: {
    src: "heels",
    pos: "centre",
    lines: ["Выбери", "свою"],
    sub: "Анкеты с настоящими фото",
  },
  premium: {
    src: "chandelier",
    pos: "centre",
    lines: ["Закрытый", "каталог"],
    sub: "Только для своих",
  },
  evening: {
    src: "champagne",
    pos: "centre",
    lines: ["Вечер", "под ключ"],
    sub: "Одна фраза — консьерж соберёт всё",
  },
  privacy: {
    src: "darkBokeh",
    pos: "centre",
    lines: ["Никто", "не узнает"],
    sub: "Без звонков, имён и следов",
  },
  today: {
    src: "dubaiNight",
    pos: "centre",
    lines: ["Свободны", "сегодня"],
    sub: "Встреча возможна уже вечером",
  },
  elite: {
    src: "goldHeels",
    pos: "centre",
    lines: ["Спутница", "вашего уровня"],
    sub: "Стиль, манеры, конфиденциальность",
  },
  travel: {
    src: "planeWindow",
    pos: "centre",
    lines: ["Летим", "вместе?"],
    sub: "Спутница для любой поездки",
  },
  verified: {
    src: "warmBokeh",
    pos: "centre",
    lines: ["Фото", "= реальность"],
    sub: "Проверка вживую, без подделок",
  },
  concierge: {
    src: "suiteView",
    pos: "centre",
    lines: ["Просто", "скажите"],
    sub: "Консьерж решит всё сам",
  },
  gift: {
    src: "sparkle",
    pos: "centre",
    lines: ["Подарок", "без имени"],
    sub: "Доступ в закрытый каталог для друга",
  },
  vip: {
    src: "goldBokeh",
    pos: "centre",
    lines: ["Только", "для VIP"],
    sub: "Вечер по высшему разряду",
  },
};

/**
 * Localised headlines for the inline posters, so a guest sharing into an
 * English- or Arabic-speaking chat gets the picture in that language too.
 * Keys and `src`/`pos` come from POSTERS above; only the words change. These
 * render into public/promo/en/ and public/promo/ar/ (Arabic right-to-left);
 * the Russian originals in public/promo/ are left as they are.
 */
const L10N = {
  en: {
    girls: { lines: ["Choose", "yours"], sub: "Profiles with real photos" },
    premium: { lines: ["Private", "catalogue"], sub: "Members only" },
    evening: { lines: ["Evening,", "handled"], sub: "One line — the concierge does the rest" },
    privacy: { lines: ["No one", "will know"], sub: "No names, no calls, no trace" },
    today: { lines: ["Free", "today"], sub: "A meeting is possible tonight" },
    elite: { lines: ["Company", "at your level"], sub: "Style, manners, discretion" },
    travel: { lines: ["Fly", "together?"], sub: "A companion for any trip" },
    verified: { lines: ["Photo", "= real"], sub: "Live check, no fakes" },
    concierge: { lines: ["Just", "say it"], sub: "The concierge handles everything" },
    gift: { lines: ["A gift,", "no name"], sub: "Access to the private catalogue" },
    vip: { lines: ["VIP", "only"], sub: "A first-class evening" },
  },
  ar: {
    girls: { lines: ["اختَر", "رفيقتك"], sub: "ملفات بصور حقيقية" },
    premium: { lines: ["الكتالوج", "المغلق"], sub: "للأعضاء فقط" },
    evening: { lines: ["أمسية", "جاهزة"], sub: "جملة واحدة ويتكفّل الكونسيرج بالباقي" },
    privacy: { lines: ["لن يعرف", "أحد"], sub: "بلا أسماء أو مكالمات أو أثر" },
    today: { lines: ["متاحات", "الليلة"], sub: "اللقاء ممكن هذا المساء" },
    elite: { lines: ["رفيقة", "بمستواك"], sub: "أناقة وذوق وخصوصية" },
    travel: { lines: ["نسافر", "معاً؟"], sub: "رفيقة لأي رحلة" },
    verified: { lines: ["الصورة", "حقيقية"], sub: "تحقّق مباشر بلا تزييف" },
    concierge: { lines: ["فقط", "اطلب"], sub: "الكونسيرج يرتّب كل شيء" },
    gift: { lines: ["هدية", "بلا اسم"], sub: "دخول إلى الكتالوج المغلق" },
    vip: { lines: ["لكبار", "الضيوف"], sub: "أمسية من الطراز الأول" },
  },
};

const AR_SERIF = "'Noto Naskh Arabic','Noto Serif Display','DejaVu Serif',serif";
const AR_SANS = "'Noto Naskh Arabic','Inter Tight','DejaVu Sans',sans-serif";

/** System cards (topics match src/server/topic-card.ts). */
const CARDS = {
  cities: { src: "cityNight", pos: "centre", title: "Анкеты по городам" },
  premium: { src: "chandelier", pos: "centre", title: "Закрытый каталог" },
  gift: { src: "sparkle", pos: "centre", title: "Подарить доступ" },
  status: { src: "goldBokeh", pos: "centre", title: "Ваш статус в клубе" },
  evening: { src: "champagne", pos: "centre", title: "Вечер под ключ" },
  check: { src: "warmBokeh", pos: "centre", title: "Проверка подлинности" },
  join: { src: "goldWave", pos: "centre", title: "Для моделей и агентств" },
  services: { src: "restaurant", pos: "centre", title: "Услуги консьержа" },
  match: { src: "violetBokeh", pos: "centre", title: "Подбор под ваш вкус" },
  faq: { src: "drinkBokeh", pos: "centre", title: "Как это работает" },
  guarantee: { src: "nightBokeh", pos: "centre", title: "Приватность и защита" },
};

const GOLD = "#d4b46a";
const CREAM = "#f4ead2";
const SERIF = "'Noto Serif Display','DejaVu Serif',serif";
const SANS = "'Inter Tight','DejaVu Sans',sans-serif";
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function source(name) {
  const file = path.join(CACHE, `${name}.img`);
  try {
    return await readFile(file);
  } catch {
    const res = await fetch(SOURCES[name], { headers: { "user-agent": "promo-asset-fetch/1.0" } });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    await mkdir(CACHE, { recursive: true });
    await writeFile(file, buf);
    return buf;
  }
}

async function photo(name, w, h, pos) {
  return sharp(await source(name))
    .rotate()
    .resize(w, h, { fit: "cover", position: pos, kernel: "lanczos3" })
    .modulate({ brightness: 0.92, saturation: 0.92 })
    .toBuffer();
}

// The spade cut from the high-resolution lockup (1200 px wide): the small
// 256 px mark went soft when stretched across a whole poster.
const LOCKUP = path.join(ROOT, "public/brand/trump-curves-lockup-hq.webp");
const MARK_CROP = { left: 290, top: 25, width: 620, height: 560 };
const markCache = new Map();
/**
 * The gold brand mark (spade with the curves) as a large semi-transparent
 * watermark across the picture — the photo shows through it, and it is hard to
 * crop out. Alpha is scaled pixel by pixel (sharp's linear() on a lone alpha
 * channel left it opaque, which is why the old mark looked solid).
 */
async function watermark(width, opacity) {
  const cacheKey = `${width}:${opacity}`;
  let hit = markCache.get(cacheKey);
  if (!hit) {
    hit = (async () => {
      const { data, info } = await sharp(LOCKUP)
        .extract(MARK_CROP)
        .resize({ width, kernel: "lanczos3" })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      // The lockup's soft glow would read as a grey haze over the photo: keep
      // only the gold strokes, then make them see-through.
      for (let i = 3; i < data.length; i += 4)
        data[i] = data[i] < 110 ? 0 : Math.round(data[i] * opacity);
      return sharp(data, { raw: info }).png().toBuffer();
    })();
    markCache.set(cacheKey, hit);
  }
  return hit;
}

/** Height of the mark at a given width (keeps the crop's proportions). */
const markH = (w) => Math.round((w * MARK_CROP.height) / MARK_CROP.width);

function posterOverlay(p, W, H, lang = "ru") {
  const rtl = lang === "ar";
  const serif = rtl ? AR_SERIF : SERIF;
  const sans = rtl ? AR_SANS : SANS;
  const x = 76;
  // Right-to-left headlines hang off the right edge; everything else keeps the
  // left-anchored editorial layout, including the latin brand line.
  // Arabic is right-to-left: anchor the headline to the right margin with
  // text-anchor="end" and let the Arabic characters' own bidi shape the run.
  // (A `direction="rtl"` attribute on top of that double-flips it and the text
  // runs off the right edge, so it is deliberately left out.)
  const tx = rtl ? W - x : x;
  const anchor = rtl ? ` text-anchor="end"` : "";
  const dir = "";
  const size = 104;
  const lead = 112;
  const subY = H - 168;
  const lastY = subY - 70;
  const firstY = lastY - lead * (p.lines.length - 1);
  const ruleY = firstY - size + 6;
  const ruleX = rtl ? W - x - 64 : x;
  const lines = p.lines
    .map(
      (l, i) =>
        `<text x="${tx}" y="${firstY + i * lead}"${anchor}${dir} font-family="${serif}" font-size="${size}" ` +
        `font-weight="500" fill="${CREAM}">${esc(l)}</text>`,
    )
    .join("");
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
      `<defs>` +
      `<linearGradient id="b" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0.30" stop-color="#07060a" stop-opacity="0"/>` +
      `<stop offset="0.62" stop-color="#07060a" stop-opacity="0.62"/>` +
      `<stop offset="1" stop-color="#07060a" stop-opacity="0.96"/></linearGradient>` +
      `<linearGradient id="t" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="#07060a" stop-opacity="0.45"/>` +
      `<stop offset="0.16" stop-color="#07060a" stop-opacity="0"/></linearGradient>` +
      `</defs>` +
      `<rect width="${W}" height="${H}" fill="url(#t)"/>` +
      `<rect width="${W}" height="${H}" fill="url(#b)"/>` +
      `<rect x="${ruleX}" y="${ruleY}" width="64" height="3" rx="1.5" fill="${GOLD}"/>` +
      lines +
      `<text x="${tx}" y="${subY}"${anchor}${dir} font-family="${sans}" font-size="38" font-weight="500" ` +
      `fill="${CREAM}" fill-opacity="0.86">${esc(p.sub)}</text>` +
      `<rect x="${x}" y="${H - 112}" width="${W - 2 * x}" height="1" fill="${GOLD}" fill-opacity="0.35"/>` +
      `<text x="${x}" y="${H - 66}" font-family="${SERIF}" font-size="26" letter-spacing="9" ` +
      `fill="${GOLD}">TRUMP CURVES</text>` +
      `<text x="${W - x}" y="${H - 66}" text-anchor="end" font-family="${SANS}" font-size="24" ` +
      `font-weight="600" letter-spacing="2" fill="${GOLD}" fill-opacity="0.85">18+</text>` +
      `</svg>`,
  );
}

function cardOverlay(c, W, H) {
  const x = 72;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
      `<defs><linearGradient id="l" x1="0" y1="0" x2="1" y2="0">` +
      `<stop offset="0" stop-color="#07060a" stop-opacity="0.9"/>` +
      `<stop offset="0.55" stop-color="#07060a" stop-opacity="0.55"/>` +
      `<stop offset="1" stop-color="#07060a" stop-opacity="0.1"/></linearGradient>` +
      `<linearGradient id="b" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0.5" stop-color="#07060a" stop-opacity="0"/>` +
      `<stop offset="1" stop-color="#07060a" stop-opacity="0.7"/></linearGradient></defs>` +
      `<rect width="${W}" height="${H}" fill="url(#l)"/>` +
      `<rect width="${W}" height="${H}" fill="url(#b)"/>` +
      `<text x="${x}" y="96" font-family="${SERIF}" font-size="24" letter-spacing="9" fill="${GOLD}">TRUMP CURVES</text>` +
      `<rect x="${x}" y="${H - 190}" width="56" height="3" rx="1.5" fill="${GOLD}"/>` +
      `<text x="${x}" y="${H - 104}" font-family="${SERIF}" font-size="68" font-weight="500" fill="${CREAM}">${esc(c.title)}</text>` +
      `<text x="${W - x}" y="96" text-anchor="end" font-family="${SANS}" font-size="22" font-weight="600" ` +
      `letter-spacing="2" fill="${GOLD}" fill-opacity="0.85">18+</text>` +
      `</svg>`,
  );
}

async function main() {
  await mkdir(path.join(OUT, "card"), { recursive: true });
  const only = process.argv[2];
  // "l10n" renders only the localised (EN/AR) posters, leaving the Russian
  // originals and the system cards untouched.
  const l10nOnly = only === "l10n";
  for (const [key, p] of Object.entries(POSTERS)) {
    if (l10nOnly) break;
    if (only && only !== key) continue;
    const [W, H] = [1080, 1350];
    const markW = Math.round(W * 0.9);
    const mark = await watermark(markW, 0.4);
    const img = sharp(await photo(p.src, W, H, p.pos)).composite([
      // Large semi-transparent brand mark across the picture, centred; the
      // headline band is drawn over it.
      {
        input: mark,
        top: Math.round((H - markH(markW)) / 2 - 40),
        left: Math.round((W - markW) / 2),
      },
      { input: posterOverlay(p, W, H) },
    ]);
    const full = await img
      .jpeg({ quality: 84, mozjpeg: true, chromaSubsampling: "4:4:4" })
      .toBuffer();
    await writeFile(path.join(OUT, `${key}.jpg`), full);
    const thumb = await sharp(full)
      .resize(240, 300)
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();
    await writeFile(path.join(OUT, `${key}-t.jpg`), thumb);
    console.log("poster", key, full.length);
  }
  // Localised posters (EN / AR) into public/promo/<lang>/. The photo, crop and
  // brand mark are identical to the Russian poster; only the headline changes.
  for (const [lang, set] of Object.entries(L10N)) {
    await mkdir(path.join(OUT, lang), { recursive: true });
    for (const [key, loc] of Object.entries(set)) {
      if (only && !l10nOnly && only !== `${lang}:${key}`) continue;
      const base = POSTERS[key];
      if (!base) continue;
      const [W, H] = [1080, 1350];
      const markW = Math.round(W * 0.9);
      const mark = await watermark(markW, 0.4);
      const content = { src: base.src, pos: base.pos, lines: loc.lines, sub: loc.sub };
      const img = sharp(await photo(base.src, W, H, base.pos)).composite([
        {
          input: mark,
          top: Math.round((H - markH(markW)) / 2 - 40),
          left: Math.round((W - markW) / 2),
        },
        { input: posterOverlay(content, W, H, lang) },
      ]);
      const full = await img
        .jpeg({ quality: 84, mozjpeg: true, chromaSubsampling: "4:4:4" })
        .toBuffer();
      await writeFile(path.join(OUT, lang, `${key}.jpg`), full);
      const thumb = await sharp(full)
        .resize(240, 300)
        .jpeg({ quality: 80, mozjpeg: true })
        .toBuffer();
      await writeFile(path.join(OUT, lang, `${key}-t.jpg`), thumb);
      console.log("poster", `${lang}/${key}`, full.length);
    }
  }
  for (const [topic, c] of Object.entries(CARDS)) {
    if (l10nOnly) break;
    if (only && only !== `card:${topic}`) continue;
    const [W, H] = [1200, 630];
    const markW = Math.round((H * 0.94 * MARK_CROP.width) / MARK_CROP.height);
    const mark = await watermark(markW, 0.36);
    const img = sharp(await photo(c.src, W, H, c.pos)).composite([
      // Large semi-transparent brand mark across the card, centred.
      { input: mark, top: Math.round((H - markH(markW)) / 2), left: Math.round((W - markW) / 2) },
      { input: cardOverlay(c, W, H) },
    ]);
    const jpg = await img.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
    await writeFile(path.join(OUT, "card", `${topic}.jpg`), jpg);
    console.log("card", topic, jpg.length);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
