// Generates the static brand images in public/: favicon, Apple touch icon and
// the Open Graph preview shown when a link is shared in Telegram or messengers.
// The artwork is a text-free ornament, so it stays correct when the brand name
// is changed from the admin panel (the name itself comes from og:title).
//
//   node scripts/brand-assets.mjs
import sharp from "sharp";
import { writeFile, mkdir } from "node:fs/promises";

const PAPER = "#13070b";
const WINE = "#6b1426";
const BRASS = "#d1a65e";
const BRASS_2 = "#e3c084";

// Art-deco mark: a brass ring holding two nested diamonds, centred on (0,0), radius 100.
const mark = (stroke = 4) => `
  <circle r="92" fill="none" stroke="${BRASS}" stroke-width="${stroke}"/>
  <path d="M0 -70 L48 0 L0 70 L-48 0 Z" fill="none" stroke="${BRASS_2}" stroke-width="${stroke}"/>
  <path d="M0 -34 L23 0 L0 34 L-23 0 Z" fill="${BRASS}"/>`;

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 200 200">
  <rect x="-100" y="-100" width="200" height="200" rx="40" fill="${PAPER}"/>
  <g transform="scale(0.86)">${mark(10)}</g>
</svg>`;

const touchIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 200 200">
  <defs><radialGradient id="g" cx="50%" cy="40%" r="70%">
    <stop offset="0" stop-color="${WINE}"/><stop offset="1" stop-color="${PAPER}"/>
  </radialGradient></defs>
  <rect x="-100" y="-100" width="200" height="200" fill="url(#g)"/>
  <g transform="scale(0.7)">${mark(7)}</g>
</svg>`;

const og = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="g" cx="50%" cy="45%" r="75%">
      <stop offset="0" stop-color="${WINE}"/><stop offset="0.65" stop-color="#2b0f19"/>
      <stop offset="1" stop-color="${PAPER}"/>
    </radialGradient>
    <linearGradient id="l" x1="0" x2="1">
      <stop offset="0" stop-color="${BRASS}" stop-opacity="0"/>
      <stop offset="1" stop-color="${BRASS}" stop-opacity="0.9"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#g)"/>
  <rect x="36" y="36" width="1128" height="558" fill="none" stroke="${BRASS}" stroke-opacity="0.45" stroke-width="2"/>
  <rect x="48" y="48" width="1104" height="534" fill="none" stroke="${BRASS}" stroke-opacity="0.2" stroke-width="1"/>
  <rect x="190" y="314" width="250" height="2" fill="url(#l)"/>
  <rect x="760" y="314" width="250" height="2" fill="url(#l)" transform="rotate(180 885 315)"/>
  <g transform="translate(600 315) scale(1.15)">${mark(3)}</g>
</svg>`;

await mkdir("public", { recursive: true });
await writeFile("public/favicon.svg", favicon.trim() + "\n");
await sharp(Buffer.from(favicon)).resize(32, 32).png().toFile("public/favicon-32.png");
await sharp(Buffer.from(touchIcon)).resize(180, 180).png().toFile("public/apple-touch-icon.png");
await sharp(Buffer.from(og)).jpeg({ quality: 88, mozjpeg: true }).toFile("public/og.jpg");
console.log("public/: favicon.svg, favicon-32.png, apple-touch-icon.png, og.jpg");
