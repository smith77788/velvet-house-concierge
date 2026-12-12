// CI helper: full-page screenshots and layout assertions for key routes.
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
const require = createRequire(process.cwd() + "/");
const { chromium } = require("playwright");

const args = process.argv.slice(2);
const base = args.shift();
const out = args.shift();
const assertLayout = args.includes("--assert");
const includeRtl = args.includes("--rtl");
if (!base || !out) {
  throw new Error("Usage: screenshots.mjs <base> <out> [--assert] [--rtl] [--profile-id=<uuid>]");
}
const profileArgs = args.filter((arg) => arg.startsWith("--profile-id="));
const profileId = profileArgs.length ? profileArgs[0].slice("--profile-id=".length) : "p1";
if (
  profileArgs.length > 1 ||
  (profileArgs.length === 1 && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(profileId))
) {
  throw new Error("Expected one valid synthetic profile UUID");
}
const origin = new URL(base).origin;
const pages = [
  "/",
  "/profiles",
  `/profiles/${profileId}`,
  "/match",
  "/premium",
  "/me",
  "/watchlist",
  "/chats",
  // Anonymous negative case: syntactically valid ID, no seeded private data.
  "/chats/00000000-0000-4000-8000-000000000001",
  `/book/${profileId}`,
  "/cities",
  "/cities/moscow",
  "/services",
  "/about",
  "/faq",
  "/contact",
  "/admin",
];
const viewports = [
  ["360", { width: 360, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ["390", { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ["412", { width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ["768", { width: 768, height: 1024, deviceScaleFactor: 1, isMobile: false, hasTouch: false }],
  ["1024", { width: 1024, height: 768, deviceScaleFactor: 1, isMobile: false, hasTouch: false }],
  ["1440", { width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false }],
];
const variants = viewports.flatMap(([name, viewport]) => [[`ltr-${name}`, viewport, false]]);
if (includeRtl) {
  variants.push(...viewports.map(([name, viewport]) => [`rtl-${name}`, viewport, true]));
}

const browser = await chromium.launch();
await mkdir(out, { recursive: true });
const failures = [];
for (const [name, vp, rtl] of variants) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, ...vp });
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("vh_age_ok", "1");
      localStorage.setItem("vh_cookie_consent", "essential");
    } catch {}
  });
  const page = await ctx.newPage();
  const errors = [];
  const httpDiagnostics = [];
  let currentPath = "";
  page.on("response", (response) => {
    if (response.status() < 400) return;
    const url = new URL(response.url());
    const path = url.origin === origin ? url.pathname : "(external origin)";
    httpDiagnostics.push(`[${currentPath}] HTTP ${response.status()} ${response.request().method()} ${path}`);
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  for (const p of pages) {
    currentPath = p;
    try {
      const response = await page.goto(base + p, { waitUntil: "networkidle" });
      if (!response || response.status() >= 400) {
        throw new Error(`HTTP ${response?.status() ?? "no response"}`);
      }
      if (rtl) {
        await page.evaluate(() => {
          document.documentElement.dir = "rtl";
          document.documentElement.lang = "ar";
        });
      }
      const layout = await page.evaluate(() => ({
        title: document.title,
        bodyText: document.body.innerText.trim(),
        scrollWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        // The top bar's brand name must never be cut to "TRUMP …".
        brandClipped: (() => {
          const mark = document.querySelector(".app-brand-wordmark");
          return !!mark && mark.scrollWidth > mark.clientWidth + 1;
        })(),
      }));
      if (assertLayout) {
        if (!layout.title) throw new Error("document title is empty");
        if (!layout.bodyText) throw new Error("document body is empty");
        if (layout.scrollWidth > layout.viewportWidth + 1) {
          throw new Error(
            `horizontal overflow ${layout.scrollWidth}px > ${layout.viewportWidth}px`,
          );
        }
        if (layout.brandClipped) throw new Error("brand name is truncated in the top bar");
      }
    } catch (error) {
      failures.push(`[${name}] ${p}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    // Scroll through the page so scroll-triggered reveals fire, then back to top.
    await page.evaluate(async () => {
      const step = Math.max(200, Math.floor(window.innerHeight * 0.6));
      for (let y = 0; y < document.body.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 120));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(1200);
    const file = `${out}/${name}${p === "/" ? "-home" : p.replaceAll("/", "-")}.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log("shot", file);
  }
  if (errors.length) failures.push(`[${name}] page errors:\n${[...errors, ...httpDiagnostics].join("\n")}`);
  await ctx.close();
}
await browser.close();
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Visual checks passed for ${variants.length} viewport variants`);
}
