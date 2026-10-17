import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const styles = readFileSync(fileURLToPath(new URL("../styles.css", import.meta.url)), "utf8");
const root = readFileSync(fileURLToPath(new URL("../routes/__root.tsx", import.meta.url)), "utf8");
const topbar = readFileSync(
  fileURLToPath(new URL("../components/site/TopBar.tsx", import.meta.url)),
  "utf8",
);

describe("Mini App shell layout", () => {
  it("keeps sticky offsets and reserved bar space aligned with rendered bars", () => {
    expect(styles).toMatch(/--topbar-h:\s*3\.5rem;/);
    expect(styles).toMatch(/--tabbar-h:\s*4\.55rem;/);
    expect(styles).toMatch(/\.app-topbar-inner\s*\{[\s\S]*?height:\s*var\(--topbar-h\);/);
    expect(styles).toMatch(
      /\.app-tabbar\s*\{[\s\S]*?height:\s*calc\(var\(--tabbar-h\)\s*\+\s*var\(--safe-bottom\)\)/,
    );
    expect(styles).toMatch(/\.app-tabbar-list\s*\{[\s\S]*?height:\s*var\(--tabbar-h\);/);
  });

  it("defines the safe-area variables from the device insets", () => {
    expect(styles).toMatch(/--safe-top:\s*env\(safe-area-inset-top,\s*0px\);/);
    expect(styles).toMatch(/--safe-bottom:\s*env\(safe-area-inset-bottom,\s*0px\);/);
  });

  it("includes the top safe area when scrolling to anchored content", () => {
    expect(styles).toMatch(
      /scroll-padding-top:\s*calc\(var\(--topbar-h\)\s*\+\s*var\(--safe-top\)\s*\+\s*1rem\)/,
    );
  });

  it("keeps the root shell viewport-sized and reserves the tabbar", () => {
    expect(root).toContain("<AppShell");
    expect(root).toContain('className="app-root-shell"');
    expect(root).toContain("shouldRenderTabBar(pathname)");
    expect(root).toContain("bottomBar={bottomBar}");
    expect(styles).toMatch(
      /\.app-shell-main\s*\{[\s\S]*?min-height:\s*max\(calc\(100dvh\s*-\s*var\(--topbar-h\)\s*-\s*var\(--safe-top\)\),\s*0px\)/,
    );
    expect(styles).toMatch(/\.app-shell-main\s*\{[\s\S]*?padding-bottom:\s*6rem;/);
    expect(styles).toMatch(
      /\.app-tabbar\s*\{[\s\S]*?padding-inline:\s*env\(safe-area-inset-left\)\s+env\(safe-area-inset-right\)/,
    );
  });

  it("lets a long brand name truncate instead of pushing buttons off screen", () => {
    expect(styles).toMatch(
      /\.app-topbar-inner\s*\{[\s\S]*?grid-template-columns:\s*auto minmax\(0, 1fr\) auto;/,
    );
    expect(styles).toMatch(
      /\.app-brand-wordmark\s*\{[\s\S]*?overflow:\s*hidden;[\s\S]*?text-overflow:\s*ellipsis;/,
    );
  });

  it("keeps the top bar compact and exposes its live status", () => {
    expect(topbar).toContain('className="app-brand-status"');
    expect(styles).toMatch(/\.app-brand-status\s*\{[\s\S]*?text-transform:\s*uppercase;/);
    expect(styles).toMatch(
      /@media\s*\(max-width:\s*22rem\)[\s\S]*?\.app-topbar-inner\s*\{[\s\S]*?gap:\s*0\.5rem;/,
    );
    expect(styles).toMatch(
      /@media\s*\(max-width:\s*22rem\)[\s\S]*?\.app-brand-kicker\s*\{[\s\S]*?display:\s*none;/,
    );
  });
});
