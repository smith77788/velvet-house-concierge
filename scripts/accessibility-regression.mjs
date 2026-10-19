// Browser-level accessibility regression checks. Requires the Playwright package.
// Usage: node scripts/accessibility-regression.mjs [baseUrl] [fixturePath]
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  throw new Error(
    "Accessibility regression checks require Playwright. Install the repository's QA browser dependency before running this script.",
  );
}

const base = (process.argv[2] ?? "http://localhost:4173").replace(/\/$/, "");
const fixturePath = resolve(process.cwd(), process.argv[3] ?? "qa/accessibility-routes.json");
const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
const failures = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function record(variant, route, check, error) {
  failures.push(
    `[${variant}] ${route} — ${check}: ${error instanceof Error ? error.message : error}`,
  );
}

async function evaluateChecks(page, variant, route) {
  const result = await page.evaluate(() => {
    const visible = (el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        rect.width > 0 &&
        rect.height > 0
      );
    };
    const accessibleName = (el) => {
      const labelledBy = el.getAttribute("aria-labelledby");
      const labelledText = labelledBy
        ? labelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? "")
            .join(" ")
        : "";
      return (
        el.getAttribute("aria-label") ||
        labelledText ||
        el.getAttribute("title") ||
        (el.labels?.[0]?.textContent ?? "") ||
        el.textContent?.trim() ||
        ""
      )
        .replace(/\s+/g, " ")
        .trim();
    };
    const interactive = [
      ...document.querySelectorAll(
        'a, button, input, select, textarea, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="tab"]',
      ),
    ]
      .filter(visible)
      // An aria-hidden ancestor (e.g. the off-screen form honeypot) hides it too.
      .filter((el) => !el.disabled && !el.closest('[aria-hidden="true"]'));
    const unnamed = interactive
      .filter((el) => !accessibleName(el))
      .map((el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}`);
    const positiveTabIndex = [...document.querySelectorAll("[tabindex]")]
      .map((el) => Number(el.getAttribute("tabindex")))
      .filter((value) => value > 0);
    const liveRegions = [
      ...document.querySelectorAll('[aria-live], [role="status"], [role="alert"]'),
    ]
      .filter(visible)
      .map((el) => ({ live: el.getAttribute("aria-live"), role: el.getAttribute("role") }));
    // The tappable area: the box itself, grown by an absolutely positioned
    // ::before/::after hit area (the shell's icon buttons use inset: -0.19rem).
    const hitRect = (el) => {
      const rect = el.getBoundingClientRect();
      let { left, top, right, bottom } = rect;
      if (getComputedStyle(el).position !== "static") {
        for (const pseudo of ["::before", "::after"]) {
          const ps = getComputedStyle(el, pseudo);
          if (ps.content === "none" || ps.position !== "absolute" || ps.pointerEvents === "none")
            continue;
          const px = (v) => (v.endsWith("px") ? Number.parseFloat(v) : 0);
          left = Math.min(left, rect.left + Math.min(0, px(ps.left)));
          top = Math.min(top, rect.top + Math.min(0, px(ps.top)));
          right = Math.max(right, rect.right - Math.min(0, px(ps.right)));
          bottom = Math.max(bottom, rect.bottom - Math.min(0, px(ps.bottom)));
        }
      }
      return { width: right - left, height: bottom - top };
    };
    // WCAG 2.5.8 exempts a link inside a sentence: its size is set by the text.
    const inSentence = (el) => {
      const parent = el.parentElement;
      if (el.tagName !== "A" || !parent) return false;
      if (!getComputedStyle(el).display.startsWith("inline")) return false;
      // Text flows around it (not a row of flex/grid items).
      if (/flex|grid/.test(getComputedStyle(parent).display)) return false;
      return (parent.textContent ?? "").trim().length > (el.textContent ?? "").trim().length;
    };
    const touchTargets = interactive
      .filter((el) => !inSentence(el))
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        rect: hitRect(el),
        label: accessibleName(el),
      }))
      .filter(({ rect }) => rect.width < 44 || rect.height < 44)
      .map(
        ({ tag, rect, label }) =>
          `${tag} "${label.slice(0, 40)}" ${Math.round(rect.width)}x${Math.round(rect.height)}`,
      );
    const motion = [...document.querySelectorAll("*")]
      .filter(visible)
      .map((el) => getComputedStyle(el))
      .filter((style) => style.animationName !== "none" || style.transitionDuration !== "0s")
      .slice(0, 20)
      .map((style) => ({
        animation: style.animationDuration,
        transition: style.transitionDuration,
      }));
    const safeAreaHooks = [...document.querySelectorAll(".cta-safe, [class*='safe-area']")]
      .filter(visible)
      .map((el) => ({
        paddingBottom: getComputedStyle(el).paddingBottom,
        position: getComputedStyle(el).position,
      }));
    const focusStyle = getComputedStyle(document.documentElement);
    return {
      hasMain: Boolean(document.querySelector("main, [role=main]")),
      h1Count: document.querySelectorAll("h1").length,
      unnamed,
      positiveTabIndex,
      liveRegions,
      touchTargets,
      motion,
      safeAreaHooks,
      focusStyle: { color: focusStyle.color },
      scrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    };
  });

  assert(result.hasMain, "page has no main landmark");
  assert(result.h1Count === 1, `expected one h1, found ${result.h1Count}`);
  assert(
    result.unnamed.length === 0,
    `interactive elements without accessible names: ${result.unnamed.join(", ")}`,
  );
  assert(
    result.positiveTabIndex.length === 0,
    `positive tabindex values: ${result.positiveTabIndex.join(", ")}`,
  );
  assert(
    result.scrollWidth <= result.viewportWidth + 1,
    `horizontal overflow ${result.scrollWidth}px > ${result.viewportWidth}px`,
  );
  assert(result.focusStyle.color !== "transparent", "document has transparent default text color");
  if (route === "/profiles")
    assert(result.liveRegions.length > 0, "catalog route has no live region");
  if (variant.includes("reduced-motion")) {
    const animated = result.motion.filter(({ animation, transition }) =>
      [animation, transition].some((value) => Number.parseFloat(value) > 0.001),
    );
    assert(
      animated.length === 0,
      `reduced-motion left active animations/transitions: ${JSON.stringify(animated)}`,
    );
  }
  if (variant.startsWith("mobile")) {
    assert(
      result.touchTargets.length === 0,
      `touch targets below 44px: ${result.touchTargets.join("; ")}`,
    );
  }
}

async function visit(page, route, variant, options = {}) {
  try {
    const response = await page.goto(`${base}${route}`, { waitUntil: "networkidle" });
    assert(response && response.status() < 400, `HTTP ${response?.status() ?? "no response"}`);
    if (options.rtl) {
      await page.evaluate((lang) => {
        document.documentElement.dir = "rtl";
        document.documentElement.lang = lang;
      }, fixture.rtlLang);
    }
    await evaluateChecks(page, variant, route);

    await page.keyboard.press("Tab");
    const firstFocus = await page.evaluate(() => document.activeElement?.tagName ?? "");
    assert(
      firstFocus && firstFocus !== "BODY",
      `Tab did not move focus (active: ${firstFocus || "none"})`,
    );
    for (let i = 0; i < 5; i++) await page.keyboard.press("Tab");
    const focusState = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { focused: false, visible: false };
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        focused: true,
        visible: rect.width > 0 && rect.height > 0,
        focusRing: style.outlineStyle !== "none" || style.boxShadow !== "none",
      };
    });
    assert(
      focusState.focused && focusState.visible,
      "keyboard focus left the document or landed on an invisible element",
    );
    assert(focusState.focusRing, "focused control has no visible focus ring");
  } catch (error) {
    record(variant, route, "accessibility", error);
  }
}

const browser = await chromium.launch();
for (const viewport of fixture.viewports) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    reducedMotion: "reduce",
    hasTouch: viewport.mobile,
    isMobile: viewport.mobile,
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    localStorage.setItem("vh_age_ok", "1");
    localStorage.setItem("vh_cookie_consent", "essential");
  });
  for (const route of fixture.routes) await visit(page, route, viewport.name);
  for (const route of fixture.routes)
    await visit(page, route, `${viewport.name}-rtl`, { rtl: true });
  await context.close();
}

await browser.close();

if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    `Accessibility regression checks passed for ${fixture.routes.length} routes across ${fixture.viewports.length} LTR/RTL viewport variants.`,
  );
}
