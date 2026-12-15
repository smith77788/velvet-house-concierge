// Draws the built-in city covers (public/cities/<slug>.svg): each city's
// landmarks as a dusk silhouette in the site's dark-and-gold style, with the
// skyline reflected in water. Pure vector, a few KB each, no photo licences.
//
//   node scripts/city-art/generate.mjs
//
// The owner can replace any of them with a photo in the admin panel
// ("География" → city → «Обложка»); these are the defaults.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const W = 800;
const H = 1000;
const HORIZON = 690;

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../public/cities");

// ---------- helpers ----------

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const f = (n) => Math.round(n * 10) / 10;
const pts = (list) => list.map(([x, y]) => `${f(x)},${f(y)}`).join(" ");
const poly = (list) => `<polygon points="${pts(list)}"/>`;
const rect = (x, y, w, h) => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}"/>`;
const pathEl = (d) => `<path d="${d}"/>`;

/** Russian onion dome on a drum, with a thin cross on top. */
function onion(cx, base, w, h, { drum = 0, cross = true } = {}) {
  const b = base - drum;
  const d = [
    `M${f(cx - 0.32 * w)},${f(b)}`,
    `C${f(cx - 0.62 * w)},${f(b - 0.18 * h)} ${f(cx - 0.56 * w)},${f(b - 0.52 * h)} ${f(cx - 0.2 * w)},${f(b - 0.72 * h)}`,
    `C${f(cx - 0.07 * w)},${f(b - 0.8 * h)} ${f(cx - 0.01 * w)},${f(b - 0.9 * h)} ${f(cx)},${f(b - h)}`,
    `C${f(cx + 0.01 * w)},${f(b - 0.9 * h)} ${f(cx + 0.07 * w)},${f(b - 0.8 * h)} ${f(cx + 0.2 * w)},${f(b - 0.72 * h)}`,
    `C${f(cx + 0.56 * w)},${f(b - 0.52 * h)} ${f(cx + 0.62 * w)},${f(b - 0.18 * h)} ${f(cx + 0.32 * w)},${f(b)}Z`,
  ].join(" ");
  let out = pathEl(d);
  if (drum) out += rect(cx - 0.3 * w, b, 0.6 * w, drum + 1);
  if (cross) {
    const t = b - h;
    out += rect(cx - 1, t - 0.32 * h, 2, 0.34 * h);
    out += rect(cx - 0.09 * w, t - 0.24 * h, 0.18 * w, 2);
  }
  return out;
}

/** Round (slightly pointed) mosque dome with a crescent finial. */
function dome(cx, base, w, h, { point = 0.08, finial = true, drum = 0 } = {}) {
  const l = cx - w / 2;
  const r = cx + w / 2;
  const b = base - drum;
  const d = `M${f(l)},${f(b)} C${f(l)},${f(b - 0.78 * h)} ${f(cx - 0.24 * w)},${f(b - h)} ${f(cx)},${f(b - h - point * h)} C${f(cx + 0.24 * w)},${f(b - h)} ${f(r)},${f(b - 0.78 * h)} ${f(r)},${f(b)}Z`;
  let out = pathEl(d);
  if (drum) out += rect(l + 0.04 * w, b, w * 0.92, drum + 1);
  if (finial) {
    const t = b - h - point * h;
    out += rect(cx - 1.2, t - 0.28 * h, 2.4, 0.3 * h);
    out += `<circle cx="${f(cx)}" cy="${f(t - 0.3 * h)}" r="${f(Math.max(2.5, 0.035 * w))}"/>`;
  }
  return out;
}

/** Slender minaret: shaft, two balconies, needle cone. */
function minaret(cx, base, w, h, { cone = 0.22 } = {}) {
  const top = base - h;
  const coneH = h * cone;
  let out = rect(cx - w / 2, top + coneH, w, h - coneH);
  out += poly([
    [cx - w * 0.62, top + coneH],
    [cx, top],
    [cx + w * 0.62, top + coneH],
  ]);
  for (const k of [0.38, 0.62]) {
    const y = top + coneH + (h - coneH) * (1 - k) - 4;
    out += rect(cx - w * 0.85, y, w * 1.7, 6);
  }
  out += rect(cx - 1, top - h * 0.06, 2, h * 0.07);
  return out;
}

/** Rows of lit windows on a facade. */
function windows(rand, x, y, w, h, { cols, rows, p = 0.45, size = 2.4 }) {
  let out = "";
  const gx = w / cols;
  const gy = h / rows;
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      if (rand() > p) continue;
      const o = (0.35 + rand() * 0.65).toFixed(2);
      out += `<rect x="${f(x + i * gx + gx / 2 - size / 2)}" y="${f(y + j * gy + gy / 2 - size / 2)}" width="${size}" height="${f(size * 1.5)}" opacity="${o}"/>`;
    }
  return out;
}

/** Generic box skyline between x0 and x1 for depth behind the landmarks. */
function skyline(rand, x0, x1, minH, maxH, { gap = 2, minW = 18, maxW = 46, spires = 0.15 } = {}) {
  let out = "";
  let x = x0;
  while (x < x1) {
    const w = minW + rand() * (maxW - minW);
    const h = minH + rand() * (maxH - minH);
    out += rect(x, HORIZON - h, w, h + 2);
    if (rand() < spires) out += rect(x + w / 2 - 1, HORIZON - h - h * 0.18, 2, h * 0.18);
    x += w + gap;
  }
  return out;
}

function stars(rand, n, maxY) {
  let out = "";
  for (let i = 0; i < n; i++) {
    const r = rand() < 0.08 ? 1.6 : 0.6 + rand() * 0.8;
    out += `<circle cx="${f(rand() * W)}" cy="${f(rand() * maxY)}" r="${f(r)}" opacity="${(0.25 + rand() * 0.65).toFixed(2)}"/>`;
  }
  return out;
}

/**
 * One card. `palette`: sky stops top→horizon, the glow colour, and the
 * silhouette tones. `back` is the far, hazy layer; `front` the landmarks.
 */
function scene({
  slug,
  seed,
  palette,
  back = "",
  front = "",
  lights = "",
  extra = "",
  moon,
  water = true,
  ground = "",
}) {
  const rand = rng(seed);
  const p = palette;
  const skyStops = p.sky.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("");
  const reflection = water
    ? `<g transform="translate(0 ${HORIZON * 2}) scale(1 -1)" mask="url(#${slug}-fade)" opacity="0.75">
        <use href="#${slug}-city"/>
      </g>`
    : "";
  let ripples = "";
  if (water) {
    for (let i = 0; i < 70; i++) {
      const y = HORIZON + 6 + Math.pow(rand(), 1.4) * (H - HORIZON - 6);
      const len = 20 + rand() * 120;
      const x = rand() * W;
      ripples += `<rect x="${f(x)}" y="${f(y)}" width="${f(len)}" height="${f(1 + rand() * 1.6)}" opacity="${(0.25 + rand() * 0.5).toFixed(2)}"/>`;
    }
  }
  const moonEl = moon
    ? `<circle cx="${moon[0]}" cy="${moon[1]}" r="${moon[2] * 3.2}" fill="url(#${slug}-moonglow)"/>
       <circle cx="${moon[0]}" cy="${moon[1]}" r="${moon[2]}" fill="${p.moon ?? "#f3e3c0"}"/>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice">
<defs>
  <linearGradient id="${slug}-sky" x1="0" y1="0" x2="0" y2="1">${skyStops}</linearGradient>
  <radialGradient id="${slug}-glow" cx="${p.glowAt?.[0] ?? 0.5}" cy="${p.glowAt?.[1] ?? 0.69}" r="0.7" gradientTransform="translate(${p.glowAt?.[0] ?? 0.5} ${p.glowAt?.[1] ?? 0.69}) scale(1 0.62) translate(-${p.glowAt?.[0] ?? 0.5} -${p.glowAt?.[1] ?? 0.69})">
    <stop offset="0" stop-color="${p.glow}" stop-opacity="0.95"/>
    <stop offset="0.4" stop-color="${p.glow}" stop-opacity="0.3"/>
    <stop offset="1" stop-color="${p.glow}" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="${slug}-glow2">
    <stop offset="0" stop-color="${p.glow}" stop-opacity="0.45"/>
    <stop offset="1" stop-color="${p.glow}" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="${slug}-moonglow">
    <stop offset="0" stop-color="${p.moon ?? "#f3e3c0"}" stop-opacity="0.35"/>
    <stop offset="1" stop-color="${p.moon ?? "#f3e3c0"}" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="${slug}-sil" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${p.silTop}"/>
    <stop offset="1" stop-color="${p.silBottom}"/>
  </linearGradient>
  <linearGradient id="${slug}-rim" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#e9cf95" stop-opacity="0.85"/>
    <stop offset="1" stop-color="#c4a56b" stop-opacity="0.1"/>
  </linearGradient>
  <linearGradient id="${slug}-water" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${p.water[0]}"/>
    <stop offset="1" stop-color="${p.water[1]}"/>
  </linearGradient>
  <linearGradient id="${slug}-fadeg" x1="0" y1="${HORIZON}" x2="0" y2="${H}" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#fff" stop-opacity="0.9"/>
    <stop offset="0.7" stop-color="#fff" stop-opacity="0"/>
  </linearGradient>
  <mask id="${slug}-fade"><rect x="0" y="${HORIZON}" width="${W}" height="${H - HORIZON}" fill="url(#${slug}-fadeg)"/></mask>
  <linearGradient id="${slug}-vignette" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#050507" stop-opacity="0.55"/>
    <stop offset="0.25" stop-color="#050507" stop-opacity="0"/>
  </linearGradient>
</defs>
<rect width="${W}" height="${H}" fill="url(#${slug}-sky)"/>
<rect width="${W}" height="${H}" fill="url(#${slug}-glow)"/>
<g fill="#fff6e2">${stars(rand, 90, HORIZON - 260)}</g>
${moonEl}
${extra}
<g id="${slug}-city">
  <g fill="${p.back}" opacity="0.9">${back}</g>
  <g fill="url(#${slug}-sil)" stroke="url(#${slug}-rim)" stroke-width="1.4" stroke-linejoin="round">${front}</g>
  <g fill="${p.light ?? "#f2c879"}">${lights}</g>
</g>
${
  water
    ? `<rect x="0" y="${HORIZON}" width="${W}" height="${H - HORIZON}" fill="url(#${slug}-water)"/>
<ellipse cx="${(p.glowAt?.[0] ?? 0.5) * W}" cy="${HORIZON + 40}" rx="${W * 0.34}" ry="120" fill="url(#${slug}-glow2)"/>
${reflection}
<rect x="0" y="${HORIZON}" width="${W}" height="1.2" fill="#e9cf95" opacity="0.45"/>
<g fill="${p.ripple ?? "#e2bf7d"}">${ripples}</g>`
    : ground
}
<rect width="${W}" height="${H}" fill="url(#${slug}-vignette)"/>
</svg>
`;
}

// ---------- cities ----------

const cities = {};

// Moscow: the Kremlin wall, the Spasskaya tower and St Basil's domes, with the
// glass towers of Moscow City far behind.
cities.moscow = () => {
  const rand = rng(11);
  const H0 = HORIZON;
  let back = "";
  // Moscow City towers, hazy, left of centre
  const towers = [
    [70, 40, 330],
    [116, 34, 380],
    [154, 44, 440],
    [204, 30, 360],
    [238, 38, 300],
    [600, 30, 210],
    [640, 26, 250],
    [675, 34, 190],
  ];
  for (const [x, w, h] of towers) {
    back += rect(x, H0 - h, w, h);
    back += poly([
      [x, H0 - h],
      [x + w / 2, H0 - h - w * 0.5],
      [x + w, H0 - h],
    ]);
  }
  back += skyline(rand, 0, W, 60, 140, { minW: 20, maxW: 50 });

  let front = "";
  // Kremlin wall with swallowtail merlons
  const wallTop = H0 - 70;
  front += rect(0, wallTop, W, 72);
  for (let x = 2; x < W; x += 18) {
    front += poly([
      [x, wallTop],
      [x, wallTop - 14],
      [x + 5, wallTop - 9],
      [x + 10, wallTop - 14],
      [x + 10, wallTop],
    ]);
  }
  // Spasskaya tower
  const sx = 300;
  front += rect(sx - 52, H0 - 250, 104, 250);
  front += rect(sx - 44, H0 - 330, 88, 82);
  front += rect(sx - 36, H0 - 392, 72, 64);
  front += rect(sx - 28, H0 - 430, 56, 40);
  for (const [dx, y] of [
    [-52, H0 - 250],
    [52, H0 - 250],
    [-44, H0 - 330],
    [44, H0 - 330],
  ]) {
    front += poly([
      [sx + dx - 6, y],
      [sx + dx, y - 26],
      [sx + dx + 6, y],
    ]);
  }
  front += poly([
    [sx - 28, H0 - 430],
    [sx, H0 - 560],
    [sx + 28, H0 - 430],
  ]);
  front += rect(sx - 1.5, H0 - 590, 3, 32);
  // St Basil's
  const bx = 560;
  front += rect(bx - 120, H0 - 160, 240, 160);
  front += rect(bx - 30, H0 - 300, 60, 140);
  front += poly([
    [bx - 30, H0 - 300],
    [bx, H0 - 410],
    [bx + 30, H0 - 300],
  ]);
  front += onion(bx, H0 - 410, 30, 44, { drum: 6 });
  const domes = [
    [-92, 200, 54, 70, 26],
    [92, 200, 54, 70, 26],
    [-52, 250, 46, 66, 30],
    [52, 250, 46, 66, 30],
    [-130, 150, 38, 52, 18],
    [130, 150, 38, 52, 18],
  ];
  for (const [dx, base, w, h, drum] of domes) {
    front += rect(bx + dx - w * 0.3, H0 - base + 10, w * 0.6, base - 10);
    front += onion(bx + dx, H0 - base + 10, w, h, { drum });
  }

  // Lights
  let lights = `<circle cx="${sx}" cy="${H0 - 290}" r="15" fill="none" stroke="#f2c879" stroke-width="2.4" opacity="0.9"/>`;
  lights += `<path d="M${sx - 7},${H0 - 590} l7,-12 l7,12 l-11,-7 h8z" fill="#ff7a5c"/>`;
  lights += windows(rand, 0, wallTop + 18, W, 40, { cols: 60, rows: 2, p: 0.08 });
  lights += windows(rand, 70, H0 - 440, 200, 300, { cols: 16, rows: 40, p: 0.12, size: 1.8 });
  lights += windows(rand, bx - 110, H0 - 140, 220, 120, { cols: 12, rows: 5, p: 0.25 });
  return scene({
    slug: "moscow",
    seed: 101,
    palette: {
      sky: [
        [0, "#07070c"],
        [0.42, "#17121c"],
        [0.6, "#3a1f1c"],
        [0.69, "#8a4a2a"],
        [0.7, "#2a1a14"],
        [1, "#0a0808"],
      ],
      glow: "#d27a3c",
      glowAt: [0.45, 0.66],
      back: "#261a1a",
      silTop: "#221615",
      silBottom: "#0b0909",
      water: ["#1b1110", "#060506"],
    },
    back,
    front,
    lights,
    moon: [545, 110, 24],
  });
};

// Saint Petersburg: the Peter and Paul spire, St Isaac's dome and a raised
// Palace Bridge over the Neva in a white night.
cities["saint-petersburg"] = () => {
  const rand = rng(22);
  const H0 = HORIZON;
  let back = skyline(rand, 0, W, 40, 90, { minW: 30, maxW: 70, spires: 0.05 });
  // embankment
  let front = rect(0, H0 - 46, W, 48);
  // St Isaac's Cathedral (right)
  const ix = 590;
  front += rect(ix - 140, H0 - 150, 280, 150);
  front += poly([
    [ix - 150, H0 - 150],
    [ix, H0 - 200],
    [ix + 150, H0 - 150],
  ]);
  front += rect(ix - 80, H0 - 260, 160, 80);
  front += dome(ix, H0 - 258, 150, 92, { point: 0.04, finial: false });
  front += rect(ix - 14, H0 - 390, 28, 48);
  front += dome(ix, H0 - 388, 30, 22, { point: 0.15, finial: false });
  front += rect(ix - 1.5, H0 - 440, 3, 34);
  for (const dx of [-120, 120]) {
    front += rect(ix + dx - 14, H0 - 210, 28, 50);
    front += dome(ix + dx, H0 - 208, 30, 22, { point: 0.2, finial: false });
  }
  // Peter and Paul Cathedral (left), the long needle spire
  const px = 210;
  front += rect(px - 120, H0 - 120, 240, 120);
  front += rect(px - 34, H0 - 230, 68, 112);
  front += rect(px - 26, H0 - 290, 52, 62);
  front += rect(px - 18, H0 - 330, 36, 42);
  front += pathEl(
    `M${px - 18},${H0 - 330} C${px - 18},${H0 - 350} ${px - 6},${H0 - 360} ${px - 6},${H0 - 372} L${px - 3},${H0 - 600} L${px + 3},${H0 - 600} L${px + 6},${H0 - 372} C${px + 6},${H0 - 360} ${px + 18},${H0 - 350} ${px + 18},${H0 - 330}Z`,
  );
  front += rect(px - 1, H0 - 640, 2, 42);
  front += onion(px + 100, H0 - 120, 28, 36, { cross: true });
  // Palace Bridge, leaves raised
  const by = H0 - 10;
  let bridge = "";
  for (const [x0, dir] of [
    [330, 1],
    [470, -1],
  ]) {
    const len = 120;
    const ang = (dir === 1 ? -62 : -118) * (Math.PI / 180);
    const ex = x0 + Math.cos(ang) * len;
    const ey = by + Math.sin(ang) * len;
    const nx = -Math.sin(ang) * 6;
    const ny = Math.cos(ang) * 6;
    bridge += poly([
      [x0 - nx, by - ny],
      [ex - nx, ey - ny],
      [ex + nx, ey + ny],
      [x0 + nx, by + ny],
    ]);
  }
  bridge += rect(300, by - 26, 36, 30) + rect(464, by - 26, 36, 30);

  let lights = windows(rand, 0, H0 - 40, W, 30, { cols: 70, rows: 2, p: 0.18 });
  lights += windows(rand, ix - 130, H0 - 140, 260, 120, { cols: 14, rows: 4, p: 0.3 });
  // gilded spire and dome catch the light
  lights += `<path d="M${px - 6},${H0 - 372} L${px - 3},${H0 - 600} L${px + 3},${H0 - 600} L${px + 6},${H0 - 372}Z" fill="#f2c879" opacity="0.85"/>`;
  lights += `<path d="M${ix - 75},${H0 - 258} C${ix - 75},${H0 - 330} ${ix - 30},${H0 - 352} ${ix},${H0 - 354} C${ix - 40},${H0 - 340} ${ix - 62},${H0 - 310} ${ix - 64},${H0 - 258}Z" fill="#f2c879" opacity="0.55"/>`;
  lights += `<g opacity="0.9">${[0, 1, 2, 3, 4, 5].map((i) => `<circle cx="${300 + i * 40}" cy="${by - 30}" r="2.4"/>`).join("")}</g>`;
  return scene({
    slug: "saint-petersburg",
    seed: 202,
    palette: {
      sky: [
        [0, "#090c16"],
        [0.38, "#1b2234"],
        [0.58, "#3d4358"],
        [0.68, "#9c8a72"],
        [0.69, "#2a2a30"],
        [1, "#08090d"],
      ],
      glow: "#e3c18a",
      glowAt: [0.55, 0.7],
      back: "#262a36",
      silTop: "#1a1c24",
      silBottom: "#0a0b0f",
      water: ["#1c1f2a", "#07080b"],
      moon: "#f6ecd2",
    },
    back,
    front: front + bridge,
    lights,
    moon: [440, 150, 22],
  });
};

// Dubai: Burj Khalifa above the skyline and the Burj Al Arab sail on the Gulf.
cities.dubai = () => {
  const rand = rng(33);
  const H0 = HORIZON;
  let back = skyline(rand, 0, W, 90, 260, { minW: 22, maxW: 48, spires: 0.35 });
  let front = "";
  // Burj Khalifa: stepped needle
  const bx = 330;
  const tiers = [
    [70, 0, 140],
    [56, 140, 260],
    [42, 260, 370],
    [30, 370, 460],
    [20, 460, 530],
    [12, 530, 580],
  ];
  for (const [w, y0, y1] of tiers) front += rect(bx - w / 2, H0 - y1, w, y1 - y0 + 1);
  for (const [w, y0, y1] of tiers.slice(0, 5)) {
    const side = w === 56 || w === 30 ? -1 : 1;
    front += rect(bx + side * (w / 2) - (side === 1 ? 0 : 10), H0 - y1 + 20, 10, y1 - y0 - 20);
  }
  front += poly([
    [bx - 6, H0 - 580],
    [bx, H0 - 660],
    [bx + 6, H0 - 580],
  ]);
  // Neighbour towers
  for (const [x, w, h] of [
    [190, 46, 300],
    [246, 30, 250],
    [430, 40, 290],
    [480, 34, 230],
  ]) {
    front += rect(x, H0 - h, w, h);
  }
  front += pathEl(`M150,${H0} L150,${H0 - 220} Q170,${H0 - 250} 190,${H0 - 220} L190,${H0}Z`);
  // Burj Al Arab, sail on an island to the right
  const sx = 650;
  front += rect(560, H0 - 18, 190, 20);
  front += pathEl(
    `M${sx - 40},${H0 - 18} L${sx - 40},${H0 - 300} L${sx - 30},${H0 - 300} C${sx + 70},${H0 - 260} ${sx + 90},${H0 - 120} ${sx + 70},${H0 - 18}Z`,
  );
  front += rect(sx - 42, H0 - 360, 4, 64);
  front += rect(sx + 40, H0 - 140, 40, 6);

  let lights = windows(rand, 0, H0 - 250, W, 240, { cols: 80, rows: 36, p: 0.07, size: 1.8 });
  lights += windows(rand, bx - 34, H0 - 560, 68, 540, { cols: 5, rows: 80, p: 0.35, size: 1.6 });
  lights += `<rect x="${bx - 1}" y="${H0 - 660}" width="2" height="80" opacity="0.7"/>`;
  lights += `<path d="M${sx - 28},${H0 - 290} C${sx + 60},${H0 - 252} ${sx + 78},${H0 - 120} ${sx + 60},${H0 - 22}" fill="none" stroke="#f2c879" stroke-width="2" opacity="0.8"/>`;
  return scene({
    slug: "dubai",
    seed: 303,
    palette: {
      sky: [
        [0, "#0a0910"],
        [0.4, "#22182a"],
        [0.58, "#5a2f33"],
        [0.67, "#c77b3d"],
        [0.69, "#e9a65a"],
        [0.7, "#2a1c14"],
        [1, "#0a0807"],
      ],
      glow: "#f0a04c",
      glowAt: [0.6, 0.7],
      back: "#3a2620",
      silTop: "#20160f",
      silBottom: "#0b0806",
      water: ["#2a1a10", "#070505"],
    },
    back,
    front,
    lights,
    moon: [150, 140, 18],
  });
};

// Abu Dhabi: the white domes and minarets of the Grand Mosque over a
// reflecting pool, lit warm against a violet dusk.
cities["abu-dhabi"] = () => {
  const rand = rng(44);
  const H0 = HORIZON;
  let back = "";
  // Etihad towers, faint and curved
  for (const [x, w, h] of [
    [600, 50, 360],
    [660, 46, 330],
    [716, 50, 300],
  ]) {
    back += pathEl(
      `M${x},${H0} L${x},${H0 - h + 30} Q${x + w / 2},${H0 - h - 20} ${x + w},${H0 - h + 40} L${x + w},${H0}Z`,
    );
  }
  back += skyline(rand, 0, 560, 40, 110, { minW: 30, maxW: 60, spires: 0.05 });
  const mosque = "#e9dcc6";
  let m = "";
  m += rect(60, H0 - 120, 680, 120);
  // arcade
  let arches = "";
  for (let x = 80; x < 720; x += 32) {
    arches += pathEl(
      `M${x},${H0} L${x},${H0 - 64} Q${x + 12},${H0 - 92} ${x + 24},${H0 - 64} L${x + 24},${H0}Z`,
    );
  }
  // main and side domes
  m += dome(400, H0 - 180, 190, 150, { drum: 60, point: 0.12 });
  for (const dx of [-150, 150]) m += dome(400 + dx, H0 - 120, 110, 86, { drum: 30 });
  for (const dx of [-250, 250]) m += dome(400 + dx, H0 - 120, 60, 46, { drum: 16 });
  for (const dx of [-205, -95, 95, 205]) m += dome(400 + dx, H0 - 120, 34, 26, { drum: 6 });
  m += rect(400 - 170, H0 - 180, 340, 62);
  // four minarets
  for (const x of [70, 730]) m += minaret(x, H0, 24, 470);
  for (const x of [130, 670]) m += minaret(x, H0, 20, 400);

  let lights = windows(rand, 0, H0 - 100, 560, 80, { cols: 40, rows: 6, p: 0.12 });
  const front = `<g fill="url(#abu-dhabi-mosque)" stroke="#f3e2bd" stroke-opacity="0.35" stroke-width="1">${m}</g><g fill="#c98d4b" opacity="0.85">${arches}</g>`;
  const extra = `<defs><linearGradient id="abu-dhabi-mosque" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mosque}"/><stop offset="0.7" stop-color="#b8a48a"/><stop offset="1" stop-color="#5a4a3c"/></linearGradient></defs>`;
  return scene({
    slug: "abu-dhabi",
    seed: 404,
    palette: {
      sky: [
        [0, "#08081a"],
        [0.4, "#1d1a3a"],
        [0.58, "#4a3352"],
        [0.67, "#a26c6a"],
        [0.69, "#d9a37a"],
        [0.7, "#2c2230"],
        [1, "#09080d"],
      ],
      glow: "#e8b27c",
      glowAt: [0.5, 0.7],
      back: "#2f2638",
      silTop: "#d8c6a8",
      silBottom: "#6a5848",
      water: ["#2a2236", "#08070b"],
      ripple: "#f0cf98",
    },
    back,
    front,
    lights,
    extra,
    moon: [140, 160, 20],
  });
};

// Sochi: snowy Caucasus peaks over the sea, the spire of the Sea Port and
// palm trees on the promenade.
cities.sochi = () => {
  const rand = rng(55);
  const H0 = HORIZON;
  let mountains = `<defs><linearGradient id="sochi-mtn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a5a74"/><stop offset="1" stop-color="#1a2232"/></linearGradient></defs><path d="M0,${H0 - 150} L80,${H0 - 230} L140,${H0 - 200} L230,${H0 - 330} L300,${H0 - 260} L380,${H0 - 300} L470,${H0 - 210} L560,${H0 - 360} L640,${H0 - 280} L720,${H0 - 320} L800,${H0 - 240} L800,${H0} L0,${H0}Z" fill="url(#sochi-mtn)"/>`;
  mountains += `<g fill="#e8eef6" opacity="0.8">
    ${poly([
      [200, H0 - 300],
      [230, H0 - 330],
      [262, H0 - 296],
      [244, H0 - 302],
      [230, H0 - 290],
      [216, H0 - 304],
    ])}
    ${poly([
      [528, H0 - 324],
      [560, H0 - 360],
      [596, H0 - 318],
      [578, H0 - 326],
      [560, H0 - 312],
      [544, H0 - 328],
    ])}
    ${poly([
      [700, H0 - 304],
      [720, H0 - 320],
      [742, H0 - 302],
      [728, H0 - 306],
      [716, H0 - 298],
    ])}
  </g>`;
  let back = skyline(rand, 0, W, 30, 80, { minW: 20, maxW: 50, spires: 0.05 });
  let front = rect(0, H0 - 24, W, 26);
  // Sea Port building with its spire
  const px = 470;
  front += rect(px - 130, H0 - 110, 260, 110);
  front += rect(px - 40, H0 - 200, 80, 100);
  front += rect(px - 28, H0 - 250, 56, 52);
  front += rect(px - 18, H0 - 290, 36, 42);
  front += poly([
    [px - 18, H0 - 290],
    [px, H0 - 420],
    [px + 18, H0 - 290],
  ]);
  front += rect(px - 1.5, H0 - 450, 3, 32);
  for (let x = px - 120; x < px + 120; x += 22) front += rect(x, H0 - 130, 10, 22);
  // Palms
  function palm(x, h, lean) {
    const tx = x + lean;
    const ty = H0 - h;
    let s = `<path d="M${x - 4},${H0} Q${x + lean * 0.3},${H0 - h * 0.5} ${tx - 2},${ty} L${tx + 2},${ty} Q${x + lean * 0.3 + 6},${H0 - h * 0.5} ${x + 4},${H0}Z"/>`;
    const fronds = [
      [-70, 10],
      [-40, -20],
      [-5, -30],
      [35, -18],
      [70, 12],
      [55, 34],
      [-55, 32],
    ];
    for (const [dx, dy] of fronds) {
      s += `<path d="M${tx},${ty} Q${tx + dx * 0.5},${ty + dy - 24} ${tx + dx},${ty + dy + 18} Q${tx + dx * 0.55},${ty + dy - 8} ${tx},${ty + 4}Z"/>`;
    }
    return s;
  }
  front += palm(120, 330, 30) + palm(205, 260, -20) + palm(700, 300, -26) + palm(760, 230, 14);

  let lights = windows(rand, px - 120, H0 - 100, 240, 80, { cols: 14, rows: 4, p: 0.45 });
  lights += windows(rand, 0, H0 - 70, W, 50, { cols: 90, rows: 3, p: 0.12, size: 1.8 });
  lights += `<rect x="${px - 8}" y="${H0 - 235}" width="16" height="22" rx="8" opacity="0.8"/>`;
  return scene({
    slug: "sochi",
    seed: 505,
    palette: {
      sky: [
        [0, "#070b14"],
        [0.42, "#13223a"],
        [0.6, "#2c4460"],
        [0.68, "#8e8a86"],
        [0.69, "#c7a47a"],
        [0.7, "#122033"],
        [1, "#05080d"],
      ],
      glow: "#d6b07a",
      glowAt: [0.5, 0.7],
      back: "#1a2434",
      silTop: "#141b26",
      silBottom: "#07090d",
      water: ["#13243a", "#04070c"],
      ripple: "#e6c890",
    },
    back,
    front,
    lights,
    extra: mountains,
    moon: [330, 130, 22],
  });
};

// Ekaterinburg: the golden domes of the Church on the Blood with the Iset
// tower and Vysotsky skyscraper rising behind, over the city pond.
cities.ekaterinburg = () => {
  const rand = rng(66);
  const H0 = HORIZON;
  let back = skyline(rand, 0, W, 60, 170, { minW: 24, maxW: 54, spires: 0.1 });
  let front = "";
  // Iset tower (tall, rounded) and Vysotsky (stepped)
  front += pathEl(`M540,${H0} L540,${H0 - 520} Q575,${H0 - 560} 610,${H0 - 520} L610,${H0}Z`);
  front += rect(572, H0 - 580, 3, 60);
  front += rect(640, H0 - 360, 70, 360) + rect(650, H0 - 410, 50, 52) + rect(662, H0 - 440, 26, 32);
  front += rect(470, H0 - 280, 54, 280);
  // Church on the Blood (left/centre)
  const cx = 280;
  front += rect(cx - 160, H0 - 150, 320, 150);
  front += poly([
    [cx - 170, H0 - 150],
    [cx, H0 - 190],
    [cx + 170, H0 - 150],
  ]);
  front += rect(cx - 40, H0 - 300, 80, 150);
  front += onion(cx, H0 - 300, 82, 104, { drum: 26 });
  for (const dx of [-90, 90]) {
    front += rect(cx + dx - 22, H0 - 240, 44, 90);
    front += onion(cx + dx, H0 - 240, 50, 64, { drum: 16 });
  }
  for (const dx of [-140, 140]) {
    front += rect(cx + dx - 14, H0 - 190, 28, 40);
    front += onion(cx + dx, H0 - 190, 32, 40, { drum: 8 });
  }
  // gilded domes catch the light
  const gild = (x, base, w, h, drum) =>
    `<g fill="#e7b85f" opacity="0.92">${onion(x, base - drum, w, h, { cross: false })}</g>`;
  let lights = gild(cx, H0 - 300, 82, 104, 26);
  for (const dx of [-90, 90]) lights += gild(cx + dx, H0 - 240, 50, 64, 16);
  for (const dx of [-140, 140]) lights += gild(cx + dx, H0 - 190, 32, 40, 8);
  lights += windows(rand, cx - 150, H0 - 130, 300, 110, { cols: 16, rows: 4, p: 0.35 });
  lights += windows(rand, 540, H0 - 510, 70, 500, { cols: 6, rows: 70, p: 0.28, size: 1.6 });
  lights += windows(rand, 640, H0 - 350, 70, 340, { cols: 6, rows: 50, p: 0.25, size: 1.6 });
  lights += windows(rand, 470, H0 - 270, 54, 260, { cols: 5, rows: 40, p: 0.2, size: 1.6 });
  return scene({
    slug: "ekaterinburg",
    seed: 606,
    palette: {
      sky: [
        [0, "#07070f"],
        [0.42, "#181530"],
        [0.6, "#352a4c"],
        [0.68, "#8c6a72"],
        [0.69, "#c49a7e"],
        [0.7, "#1c1626"],
        [1, "#07060a"],
      ],
      glow: "#d79a6a",
      glowAt: [0.4, 0.7],
      back: "#251f34",
      silTop: "#1b1724",
      silBottom: "#09080c",
      water: ["#1d1828", "#060509"],
    },
    back,
    front,
    lights,
    moon: [140, 170, 20],
  });
};

// Kazan: the Kul Sharif mosque with its turquoise domes and four minarets,
// the leaning Söyembikä tower and the Kremlin wall over the Kazanka.
cities.kazan = () => {
  const rand = rng(77);
  const H0 = HORIZON;
  let back = skyline(rand, 0, W, 40, 110, { minW: 26, maxW: 60, spires: 0.08 });
  let front = "";
  const wallTop = H0 - 60;
  front += rect(0, wallTop, W, 62);
  for (let x = 4; x < W; x += 16) front += rect(x, wallTop - 10, 8, 11);
  // Kul Sharif
  const kx = 330;
  front += rect(kx - 150, H0 - 170, 300, 170);
  for (const x of [kx - 150, kx + 150]) front += minaret(x, H0 - 60, 26, 470, { cone: 0.2 });
  for (const x of [kx - 95, kx + 95]) front += minaret(x, H0 - 60, 22, 400, { cone: 0.2 });
  // Söyembikä tower: stacked tiers, spire
  const tx = 640;
  front += rect(tx - 44, H0 - 160, 88, 160);
  front += rect(tx - 34, H0 - 230, 68, 72);
  front += rect(tx - 26, H0 - 290, 52, 62);
  front += rect(tx - 18, H0 - 340, 36, 52);
  front += rect(tx - 12, H0 - 380, 24, 42);
  front += poly([
    [tx - 12, H0 - 380],
    [tx, H0 - 470],
    [tx + 12, H0 - 380],
  ]);
  front += rect(tx - 1, H0 - 500, 2, 32);
  // Annunciation cathedral domes far right
  front += rect(720, H0 - 140, 80, 140);
  front += onion(760, H0 - 140, 36, 48, { drum: 12 });
  // turquoise dome of Kul Sharif, drawn in colour
  const dome1 = dome(kx, H0 - 230, 120, 120, { drum: 60, point: 0.32 });
  let lights = `<g fill="url(#kazan-dome)" stroke="#e9cf95" stroke-opacity="0.6" stroke-width="1.2">${dome1}</g>`;
  for (const dx of [-62, 62])
    lights += `<g fill="url(#kazan-dome)" opacity="0.95">${dome(kx + dx, H0 - 170, 46, 46, { drum: 10, point: 0.3 })}</g>`;
  lights += windows(rand, kx - 140, H0 - 160, 280, 100, { cols: 18, rows: 4, p: 0.4 });
  lights += windows(rand, 0, wallTop + 14, W, 40, { cols: 60, rows: 2, p: 0.1 });
  lights += windows(rand, tx - 40, H0 - 370, 80, 350, { cols: 3, rows: 14, p: 0.45 });
  const extra = `<defs><linearGradient id="kazan-dome" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7fd6cf"/><stop offset="0.55" stop-color="#2b8c8c"/><stop offset="1" stop-color="#0f3c40"/></linearGradient></defs>`;
  return scene({
    slug: "kazan",
    seed: 707,
    palette: {
      sky: [
        [0, "#060a10"],
        [0.42, "#10202a"],
        [0.6, "#1f3a44"],
        [0.68, "#7a8a7a"],
        [0.69, "#c9a873"],
        [0.7, "#0f1c22"],
        [1, "#05080a"],
      ],
      glow: "#d8b278",
      glowAt: [0.45, 0.7],
      back: "#18282f",
      silTop: "#121b20",
      silBottom: "#06090b",
      water: ["#10222a", "#04070a"],
    },
    back,
    front,
    lights,
    extra,
    moon: [130, 150, 20],
  });
};

// Novosibirsk: the great silver dome of the Opera and Ballet Theatre, with
// the arches of the bridge over the frozen Ob in a winter night.
cities.novosibirsk = () => {
  const rand = rng(88);
  const H0 = HORIZON;
  let back = skyline(rand, 0, W, 70, 200, { minW: 24, maxW: 56, spires: 0.08 });
  let front = "";
  const tx = 330;
  // theatre body
  front += rect(tx - 230, H0 - 150, 460, 150);
  front += rect(tx - 90, H0 - 250, 180, 100);
  front += dome(tx, H0 - 250, 260, 120, { point: 0, finial: false, drum: 0 });
  front +=
    rect(tx - 14, H0 - 392, 28, 26) + dome(tx, H0 - 392, 28, 16, { point: 0.3, finial: false });
  // portico with columns
  front += poly([
    [tx - 110, H0 - 190],
    [tx, H0 - 232],
    [tx + 110, H0 - 190],
  ]);
  let cols = "";
  for (let x = tx - 100; x <= tx + 92; x += 24) cols += rect(x, H0 - 188, 9, 188);
  // bridge to the right
  let bridge = rect(520, H0 - 70, 280, 12);
  for (const x0 of [520, 610, 700]) {
    bridge += `<path d="M${x0},${H0 - 58} Q${x0 + 45},${H0 - 150} ${x0 + 90},${H0 - 58}" fill="none" stroke-width="6"/>`;
    bridge += rect(x0 - 4, H0 - 70, 8, 70);
  }
  let lights = windows(rand, tx - 220, H0 - 140, 440, 120, { cols: 24, rows: 4, p: 0.4 });
  lights += windows(rand, 0, H0 - 200, W, 180, { cols: 80, rows: 24, p: 0.06, size: 1.8 });
  lights += `<g opacity="0.9">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) => `<circle cx="${524 + i * 22}" cy="${H0 - 76}" r="2.2"/>`).join("")}</g>`;
  // silver highlight on the dome
  lights += `<path d="M${tx - 120},${H0 - 252} C${tx - 116},${H0 - 330} ${tx - 50},${H0 - 370} ${tx},${H0 - 370} C${tx - 60},${H0 - 352} ${tx - 100},${H0 - 310} ${tx - 104},${H0 - 252}Z" fill="#cfd6e2" opacity="0.5"/>`;
  // snow
  let snow = "";
  for (let i = 0; i < 120; i++)
    snow += `<circle cx="${f(rand() * W)}" cy="${f(rand() * H0)}" r="${f(0.8 + rand() * 1.6)}" opacity="${(0.2 + rand() * 0.5).toFixed(2)}"/>`;
  return scene({
    slug: "novosibirsk",
    seed: 808,
    palette: {
      sky: [
        [0, "#060912"],
        [0.42, "#121c30"],
        [0.6, "#263650"],
        [0.68, "#6e7890"],
        [0.69, "#b8a588"],
        [0.7, "#1a2030"],
        [1, "#06080c"],
      ],
      glow: "#c9b48e",
      glowAt: [0.42, 0.7],
      back: "#1b2436",
      silTop: "#1a202c",
      silBottom: "#080a0e",
      water: ["#2a3244", "#07090d"],
      ripple: "#dfe4ee",
    },
    back,
    front:
      front +
      `<g fill="#0d1016">${cols}</g><g fill="none" stroke="url(#novosibirsk-rim)">${bridge.replace(/<rect /g, '<rect fill="url(#novosibirsk-sil)" ')}</g>`,
    lights: lights + `<g fill="#eef2f8">${snow}</g>`,
    moon: [530, 150, 22],
  });
};

// Phuket: the Big Buddha on its hill above a bay of limestone islands, a
// longtail boat and palm fronds at sunset.
cities.phuket = () => {
  const rand = rng(99);
  const H0 = HORIZON;
  let back = "";
  // distant karst islands
  back += pathEl(
    `M420,${H0} C430,${H0 - 90} 470,${H0 - 120} 490,${H0 - 80} C500,${H0 - 60} 520,${H0 - 70} 530,${H0}Z`,
  );
  back += pathEl(
    `M560,${H0} C566,${H0 - 160} 600,${H0 - 190} 620,${H0 - 140} C640,${H0 - 100} 650,${H0 - 60} 660,${H0}Z`,
  );
  back += pathEl(`M690,${H0} C700,${H0 - 70} 730,${H0 - 90} 744,${H0 - 50} L750,${H0}Z`);
  let front = "";
  // hill with Big Buddha
  front += pathEl(
    `M0,${H0} L0,${H0 - 200} C80,${H0 - 240} 160,${H0 - 280} 250,${H0 - 290} C330,${H0 - 290} 380,${H0 - 200} 430,${H0 - 120} C450,${H0 - 80} 470,${H0 - 30} 500,${H0}Z`,
  );
  const bx = 240;
  const by = H0 - 286;
  // seated figure in white marble: pedestal, lap, torso and arms, head
  let buddha = poly([
    [bx - 120, by + 4],
    [bx - 104, by - 24],
    [bx + 104, by - 24],
    [bx + 120, by + 4],
  ]);
  buddha += pathEl(
    `M${bx - 112},${by - 22} C${bx - 120},${by - 62} ${bx - 84},${by - 92} ${bx - 76},${by - 112} C${bx - 84},${by - 160} ${bx - 74},${by - 200} ${bx - 50},${by - 214} Q${bx - 30},${by - 224} ${bx - 12},${by - 226} L${bx + 12},${by - 226} Q${bx + 30},${by - 224} ${bx + 50},${by - 214} C${bx + 74},${by - 200} ${bx + 84},${by - 160} ${bx + 76},${by - 112} C${bx + 84},${by - 92} ${bx + 120},${by - 62} ${bx + 112},${by - 22}Z`,
  );
  buddha += rect(bx - 10, by - 236, 20, 14);
  buddha += `<ellipse cx="${bx}" cy="${by - 266}" rx="28" ry="34"/>`;
  buddha += `<ellipse cx="${bx - 28}" cy="${by - 258}" rx="6" ry="17"/><ellipse cx="${bx + 28}" cy="${by - 258}" rx="6" ry="17"/>`;
  buddha += pathEl(`M${bx - 18},${by - 292} Q${bx},${by - 330} ${bx + 18},${by - 292}Z`);
  // folded hands and the robe line
  const robe = `<path d="M${bx - 40},${by - 60} Q${bx},${by - 40} ${bx + 40},${by - 60}" fill="none" stroke="#8a7a68" stroke-width="2.5"/><path d="M${bx - 44},${by - 206} Q${bx - 10},${by - 150} ${bx + 30},${by - 70}" fill="none" stroke="#8a7a68" stroke-width="2"/>`;
  // longtail boat
  front += pathEl(
    `M300,${H0 + 4} Q360,${H0 + 14} 450,${H0 + 2} L470,${H0 - 26} Q440,${H0 - 6} 300,${H0 - 4}Z`,
  );
  front += rect(330, H0 - 28, 50, 22);
  let lights = `<circle cx="${bx}" cy="${by - 170}" r="180" fill="url(#phuket-halo)"/>`;
  lights += `<g transform="translate(${bx} ${by}) scale(0.78) translate(${-bx} ${-by})"><g fill="url(#phuket-marble)" stroke="#fff1d6" stroke-opacity="0.4">${buddha}</g>${robe}</g>`;
  lights += windows(rand, 0, H0 - 160, 420, 140, { cols: 40, rows: 10, p: 0.05, size: 2 });
  const extra = `<defs><radialGradient id="phuket-halo"><stop offset="0" stop-color="#ffe2a8" stop-opacity="0.35"/><stop offset="1" stop-color="#ffe2a8" stop-opacity="0"/></radialGradient><linearGradient id="phuket-marble" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbefdc"/><stop offset="0.6" stop-color="#d9c3a6"/><stop offset="1" stop-color="#8a6e58"/></linearGradient></defs>
  <circle cx="560" cy="${H0 - 40}" r="70" fill="#ffcf8a" opacity="0.9"/>`;
  return scene({
    slug: "phuket",
    seed: 909,
    palette: {
      sky: [
        [0, "#0b0812"],
        [0.36, "#2a1530"],
        [0.55, "#7a3540"],
        [0.65, "#d9744a"],
        [0.69, "#f4b36a"],
        [0.7, "#4a2420"],
        [1, "#0c0606"],
      ],
      glow: "#ff9b55",
      glowAt: [0.7, 0.68],
      back: "#4a2228",
      silTop: "#1c0f10",
      silBottom: "#080505",
      water: ["#4a2420", "#0a0505"],
      ripple: "#ffc985",
    },
    back,
    front,
    lights,
    extra,
  });
};

// Any other city (added by the owner, until they upload a photo): a quiet
// skyline of no particular place.
cities.default = () => {
  const rand = rng(1234);
  const H0 = HORIZON;
  const back = skyline(rand, 0, W, 80, 220, { minW: 26, maxW: 60, spires: 0.2 });
  let front = "";
  let lights = "";
  for (const [x, w, h] of [
    [90, 70, 300],
    [170, 50, 380],
    [230, 80, 260],
    [420, 60, 420],
    [490, 90, 320],
    [600, 56, 360],
    [670, 80, 240],
  ]) {
    front += rect(x, H0 - h, w, h);
    lights += windows(rand, x + 4, H0 - h + 10, w - 8, h - 20, {
      cols: Math.round(w / 12),
      rows: Math.round(h / 12),
      p: 0.22,
      size: 2,
    });
  }
  front += rect(441, H0 - 470, 18, 52) + rect(449, H0 - 520, 2, 52);
  return scene({
    slug: "default",
    seed: 4321,
    palette: {
      sky: [
        [0, "#07070c"],
        [0.42, "#16141e"],
        [0.6, "#2e2426"],
        [0.68, "#8a6a4a"],
        [0.69, "#c9a46e"],
        [0.7, "#1e1814"],
        [1, "#080706"],
      ],
      glow: "#d4a464",
      glowAt: [0.55, 0.7],
      back: "#262024",
      silTop: "#1c1716",
      silBottom: "#0a0908",
      water: ["#1e1814", "#070605"],
    },
    back,
    front,
    lights,
    moon: [170, 160, 20],
  });
};

mkdirSync(OUT, { recursive: true });
for (const [slug, draw] of Object.entries(cities)) {
  const svg = draw().replace(/\n\s*\n/g, "\n");
  writeFileSync(path.join(OUT, `${slug}.svg`), svg);
  console.log(`${slug}.svg  ${(svg.length / 1024).toFixed(1)} KB`);
}
