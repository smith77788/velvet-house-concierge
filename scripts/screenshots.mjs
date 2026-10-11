// CI helper: full-page screenshots of key routes (mobile + desktop).
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/");
const { chromium } = require("playwright");

const [base, out] = process.argv.slice(2);
const pages = [
  "/",
  "/profiles",
  "/profiles/p1",
  "/cities",
  "/cities/moscow",
  "/services",
  "/about",
  "/faq",
  "/contact",
  "/admin",
];
const viewports = {
  mobile: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { width: 1440, height: 900 },
};

const browser = await chromium.launch();
for (const [name, vp] of Object.entries(viewports)) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, ...vp });
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("vh_age_ok", "1");
      localStorage.setItem("vh_cookie_consent", "essential");
    } catch {}
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const p of pages) {
    await page.goto(base + p, { waitUntil: "networkidle" });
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
  if (errors.length) console.log(`[${name}] page errors:\n` + errors.join("\n"));
  await ctx.close();
}
await browser.close();
