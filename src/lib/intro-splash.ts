/**
 * Launch intro: the Trump Curves lockup assembles from a swarm of small gold
 * crystals that spiral in from depth, settles into the crisp logo with a glow
 * and a light sweep, then the screen fades away.
 *
 * It runs as an inline script at the very top of <body> (see __root.tsx), so it
 * starts at first paint — before the app's bundle has loaded or hydrated — and
 * never waits on React. It is fully self-contained (no imports, no closures
 * over module scope) because it is shipped as `introSplash.toString()`.
 *
 * Shown once per Telegram launch (sessionStorage) and once per browser on the
 * web (localStorage); skipped for automation/crawlers. It can never hold the
 * app for long: a tap skips it, a slow logo download or a hidden tab ends it,
 * and a hard cap removes it after a few seconds whatever happens.
 */
export function introSplash(): void {
  type TgWebApp = {
    initData?: string;
    ready?: () => void;
    expand?: () => void;
    isVersionAtLeast?: (v: string) => boolean;
    setHeaderColor?: (c: string) => void;
    setBackgroundColor?: (c: string) => void;
  };
  const d = document;
  const html = d.documentElement;
  const tgw = (window as Window & { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp;
  const inTelegram = !!tgw?.initData;
  const PAPER = "#090807";

  if (
    navigator.webdriver ||
    /bot|crawl|spider|slurp|lighthouse|headless/i.test(navigator.userAgent)
  )
    return;
  try {
    const store = inTelegram ? sessionStorage : localStorage;
    if (store.getItem("vh:intro")) return;
    store.setItem("vh:intro", "1");
  } catch {
    return; // storage blocked: don't risk replaying it on every page load
  }

  // Inside Telegram, drop the client's own loading placeholder now so the intro
  // is what the guest sees, in the brand colours (initTelegram repeats this).
  if (tgw) {
    try {
      tgw.ready?.();
      tgw.expand?.();
      if (tgw.isVersionAtLeast?.("6.1")) {
        tgw.setHeaderColor?.(PAPER);
        tgw.setBackgroundColor?.(PAPER);
      }
    } catch {
      /* older clients */
    }
  }

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const startedAt = performance.now();

  const root = d.createElement("div");
  root.id = "vh-intro";
  root.setAttribute("aria-hidden", "true");
  root.style.cssText =
    "position:fixed;inset:0;z-index:2147483000;background:radial-gradient(120% 80% at 50% 44%,#1a140c 0%,#0d0b09 45%," +
    PAPER +
    " 100%);transition:opacity .65s ease;touch-action:none;-webkit-user-select:none;user-select:none";
  const cv = d.createElement("canvas");
  cv.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;transition:transform .9s cubic-bezier(.2,.7,.2,1)";
  root.appendChild(cv);
  // A sibling of <body>, not inside it: React hydrates <body> and must not
  // find a node it never rendered there.
  html.appendChild(root);
  const ctx = cv.getContext("2d");
  if (!ctx) {
    root.remove();
    return;
  }

  // Layout (css px) — recomputed on resize: Telegram expands the view mid-intro.
  let W = 0;
  let H = 0;
  let dpr = 1;
  const LOGO_RATIO = 472 / 640; // trump-curves-lockup.webp
  let lw = 0;
  let lh = 0;
  let lx = 0;
  let ly = 0;
  const layout = () => {
    W = innerWidth;
    H = innerHeight;
    dpr = Math.min(devicePixelRatio || 1, 2);
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    lw = Math.min(W * 0.84, 460, (H * 0.62) / LOGO_RATIO);
    lh = lw * LOGO_RATIO;
    lx = (W - lw) / 2;
    ly = (H - lh) / 2 - H * 0.02;
  };
  layout();
  addEventListener("resize", layout);

  // Crystal sprites: a hard faceted core with a soft halo, in six gold tones
  // from deep bronze to champagne. Drawn additively, overlaps bloom.
  const TONES = [
    [138, 98, 46],
    [176, 130, 62],
    [206, 162, 88],
    [226, 190, 122],
    [242, 216, 160],
    [255, 240, 205],
  ];
  const SPR = 32;
  const sprites = TONES.map(([r, g, b]) => {
    const c = d.createElement("canvas");
    c.width = c.height = SPR;
    const x = c.getContext("2d")!;
    const m = SPR / 2;
    const halo = x.createRadialGradient(m, m, 0, m, m, m);
    halo.addColorStop(0, `rgba(${r},${g},${b},0.42)`);
    halo.addColorStop(0.25, `rgba(${r},${g},${b},0.18)`);
    halo.addColorStop(1, `rgba(${r},${g},${b},0)`);
    x.fillStyle = halo;
    x.fillRect(0, 0, SPR, SPR);
    // Diamond facet with a bright tip.
    x.beginPath();
    x.moveTo(m, m - 6);
    x.lineTo(m + 3.6, m);
    x.lineTo(m, m + 6);
    x.lineTo(m - 3.6, m);
    x.closePath();
    const facet = x.createLinearGradient(m - 4, m - 6, m + 4, m + 6);
    facet.addColorStop(0, "rgba(255,250,235,1)");
    facet.addColorStop(0.5, `rgba(${r},${g},${b},1)`);
    facet.addColorStop(1, `rgba(${(r * 0.55) | 0},${(g * 0.55) | 0},${(b * 0.55) | 0},1)`);
    x.fillStyle = facet;
    x.fill();
    return c;
  });

  // Particles: target (u, v) on the logo in 0..1, a start offset in 3D around
  // the screen centre, tone, size, twinkle phase and arrival delay.
  type P = {
    u: number;
    v: number;
    sx: number;
    sy: number;
    sz: number;
    tone: number;
    size: number;
    ph: number;
    delay: number;
  };
  const small = Math.min(innerWidth, innerHeight) < 500;
  const COUNT = small ? 1500 : 2300;
  // The swarm exists from the first frame, drifting on a wide shell around the
  // centre (some behind the screen, some in front, so it reads as volume); the
  // logo, once decoded, only hands each crystal its place.
  let parts: P[] = [];
  for (let k = 0; k < COUNT; k++) {
    const a = Math.random() * Math.PI * 2;
    const rr = 0.55 + Math.random() * 0.75;
    parts.push({
      u: 0.5,
      v: 0.5,
      sx: Math.cos(a) * rr,
      sy: Math.sin(a) * rr * 0.9,
      sz: -0.35 + Math.random() * 1.9,
      tone: (Math.random() * 6) | 0,
      size: 0.55 + Math.random() * 0.75,
      ph: Math.random() * Math.PI * 2,
      delay: 0,
    });
  }

  const img = new Image();
  img.decoding = "async";
  img.fetchPriority = "high";
  img.src = "/brand/trump-curves-lockup.webp";
  let logoReady = false;
  let t0 = 0; // when the assembly began
  let preSpin = 0; // drift accumulated while waiting for the logo
  let glow: HTMLCanvasElement | null = null;
  let shine: HTMLCanvasElement | null = null;

  const sample = () => {
    // Sample the logo's opaque pixels on a grid; their colour picks the tone,
    // so the crystals reproduce the logo's own gold gradient.
    const sw = 320;
    const sh = Math.round(sw * LOGO_RATIO);
    const c = d.createElement("canvas");
    c.width = sw;
    c.height = sh;
    const x = c.getContext("2d", { willReadFrequently: true })!;
    x.drawImage(img, 0, 0, sw, sh);
    const data = x.getImageData(0, 0, sw, sh).data;
    const pool: number[] = [];
    for (let y = 0; y < sh; y += 1)
      for (let xx = 0; xx < sw; xx += 1) {
        const i = (y * sw + xx) * 4;
        if (data[i + 3] > 170) pool.push(i);
      }
    const n = Math.min(parts.length, pool.length);
    for (let k = 0; k < n; k++) {
      const j = k + Math.floor(Math.random() * (pool.length - k));
      const i = pool[j];
      pool[j] = pool[k];
      const px = (i / 4) % sw;
      const py = Math.floor(i / 4 / sw);
      const lum = (data[i] * 0.3 + data[i + 1] * 0.55 + data[i + 2] * 0.15) / 255;
      const p = parts[k];
      p.u = (px + Math.random()) / sw;
      p.v = (py + Math.random()) / sh;
      p.tone = Math.max(0, Math.min(5, Math.round(lum * 6 - 0.6)));
      p.delay = Math.random() * 0.6 + p.u * 0.3 + p.v * 0.1; // 0..1, sweeps left to right
    }
    parts = parts.slice(0, n);

    // Glow: the logo shrunk to 1/10 and scaled back up is a cheap, portable
    // blur (ctx.filter is missing on older iOS).
    glow = d.createElement("canvas");
    glow.width = 64;
    glow.height = Math.round(64 * LOGO_RATIO);
    glow.getContext("2d")!.drawImage(img, 0, 0, glow.width, glow.height);
    shine = d.createElement("canvas");
  };

  img.onload = () => {
    try {
      sample();
      logoReady = true;
      t0 = performance.now();
      preSpin = (t0 - startedAt) * 0.0005;
    } catch {
      finish(true);
    }
  };
  img.onerror = () => finish(true);

  // Timeline (ms from t0).
  const FLY = reduceMotion ? 0 : 1350; // one crystal's flight
  const SPREAD = reduceMotion ? 0 : 560; // max arrival delay
  const REVEAL_AT = FLY + SPREAD - 120;
  const REVEAL = reduceMotion ? 450 : 700;
  const SWEEP_AT = REVEAL_AT + 260;
  const SWEEP = 1000;
  const HOLD_UNTIL = SWEEP_AT + SWEEP + 150;
  const HARD_CAP = 5500; // from script start, whatever happens

  let done = false;
  let raf = 0;
  let slowFrames = 0;
  let last = 0;

  function finish(fast?: boolean) {
    if (done) return;
    done = true;
    removeEventListener("resize", layout);
    root.style.pointerEvents = "none";
    root.style.transition = `opacity ${fast ? 0.3 : 0.65}s ease`;
    root.style.opacity = "0";
    if (!fast) cv.style.transform = "scale(1.06)";
    setTimeout(
      () => {
        cancelAnimationFrame(raf);
        root.remove();
      },
      fast ? 320 : 700,
    );
  }

  root.addEventListener("pointerdown", () => finish(true));
  d.addEventListener("visibilitychange", () => d.hidden && finish(true));
  setTimeout(() => finish(), HARD_CAP);
  // The logo should be cached or tiny; if it isn't here soon, get out of the way.
  setTimeout(() => !logoReady && finish(true), 1800);

  const ease = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const clamp = (p: number) => (p < 0 ? 0 : p > 1 ? 1 : p);

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    // Weak phone: halve the swarm once rather than stutter.
    if (last && now - last > 40 && ++slowFrames === 6 && parts.length > 600)
      parts = parts.filter((_, i) => i % 2 === 0);
    last = now;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const cx = W / 2;
    const cy = H / 2;
    const R = Math.max(W, H) * 0.75;
    const F = 1.2; // perspective focal length, in units of R

    // Until the logo is decoded the swarm just drifts (t stays 0).
    const t = logoReady ? now - t0 : 0;
    const spin = logoReady ? preSpin : (now - startedAt) * 0.0005;
    const reveal = logoReady ? clamp((t - REVEAL_AT) / REVEAL) : 0;
    const revealE = reveal * reveal * (3 - 2 * reveal);

    // Warm light pooling behind the logo as it forms.
    const pool = clamp(t / (FLY + SPREAD));
    const bg = ctx.createRadialGradient(cx, ly + lh * 0.42, 0, cx, ly + lh * 0.42, lw * 0.9);
    bg.addColorStop(0, `rgba(214,170,96,${0.16 * pool})`);
    bg.addColorStop(1, "rgba(214,170,96,0)");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Crystals.
    if ((logoReady || !reduceMotion) && (!reduceMotion || reveal < 1)) {
      ctx.globalCompositeOperation = "lighter";
      const fade = 1 - revealE * 0.95;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        const k = !logoReady ? 0 : reduceMotion ? 1 : ease(clamp((t - p.delay * SPREAD) / FLY));
        const rem = 1 - k;
        // Offset from the target shrinks while spiralling about the vertical axis.
        const ang = rem * (2.4 + spin);
        const ox = p.sx * R * rem;
        const oz = p.sz * R * rem;
        const rx = ox * Math.cos(ang) - oz * Math.sin(ang);
        const rz = ox * Math.sin(ang) + oz * Math.cos(ang);
        const ry = p.sy * R * rem;
        const s = F / (F + rz / R);
        if (s <= 0) continue;
        const tx = lx + p.u * lw;
        const ty = ly + p.v * lh;
        const x = cx + (tx - cx + rx) * s;
        const y = cy + (ty - cy + ry) * s;
        const tw = 0.6 + 0.4 * Math.sin(now * 0.008 + p.ph);
        const size = p.size * s * (small ? 7 : 8) * (1 + rem * 0.8);
        ctx.globalAlpha = clamp((0.4 + 0.6 * k) * tw * fade * clamp((now - startedAt) / 400));
        ctx.drawImage(sprites[p.tone], x - size / 2, y - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }

    if (reveal > 0) {
      // Glow halo, then the crisp logo itself.
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.35 * revealE;
      ctx.drawImage(glow!, lx - lw * 0.06, ly - lh * 0.06, lw * 1.12, lh * 1.12);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = revealE;
      ctx.drawImage(img, lx, ly, lw, lh);
      ctx.globalAlpha = 1;

      // A diagonal light sweep across the metal, clipped to the logo.
      const sw = clamp((t - SWEEP_AT) / SWEEP);
      if (sw > 0 && sw < 1 && shine) {
        const bw = Math.round(lw * dpr);
        const bh = Math.round(lh * dpr);
        if (shine.width !== bw || shine.height !== bh) {
          shine.width = bw;
          shine.height = bh;
        }
        const sx = shine.getContext("2d")!;
        sx.globalCompositeOperation = "source-over";
        sx.clearRect(0, 0, bw, bh);
        sx.drawImage(img, 0, 0, bw, bh);
        sx.globalCompositeOperation = "source-in";
        const pos = -0.4 + sw * 1.8;
        const lg = sx.createLinearGradient(bw * pos, 0, bw * (pos + 0.35), bh);
        lg.addColorStop(0, "rgba(255,248,230,0)");
        lg.addColorStop(0.5, "rgba(255,248,230,0.75)");
        lg.addColorStop(1, "rgba(255,248,230,0)");
        sx.fillStyle = lg;
        sx.fillRect(0, 0, bw, bh);
        ctx.globalCompositeOperation = "lighter";
        ctx.drawImage(shine, lx, ly, lw, lh);
        ctx.globalCompositeOperation = "source-over";
      }
    }

    // Leave once the logo has shone — and the app beneath is live (or the cap
    // is near: the server-rendered page is already there to read).
    if (t > HOLD_UNTIL && (html.hasAttribute("data-hydrated") || now - startedAt > HARD_CAP - 900))
      finish();
  };
  raf = requestAnimationFrame(frame);
}

/** The inline <script> body: runs the intro at once, never throws. */
export const INTRO_SPLASH_SCRIPT = `try{(${introSplash.toString()})()}catch(e){var n=document.getElementById("vh-intro");n&&n.remove()}`;
