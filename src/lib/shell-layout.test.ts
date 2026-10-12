import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const styles = readFileSync(fileURLToPath(new URL("../styles.css", import.meta.url)), "utf8");

describe("Mini App shell layout", () => {
  it("keeps sticky offsets and reserved bar space aligned with rendered bars", () => {
    expect(styles).toMatch(/--topbar-h:\s*4\.4rem;/);
    expect(styles).toMatch(/--tabbar-h:\s*4\.55rem;/);
    expect(styles).toMatch(/\.app-topbar-inner\s*\{[\s\S]*?height:\s*var\(--topbar-h\);/);
    expect(styles).toMatch(
      /\.app-tabbar\s*\{[\s\S]*?height:\s*calc\(var\(--tabbar-h\)\s*\+\s*env\(safe-area-inset-bottom\)\)/,
    );
    expect(styles).toMatch(/\.app-tabbar-list\s*\{[\s\S]*?height:\s*var\(--tabbar-h\);/);
  });

  it("includes the top safe area when scrolling to anchored content", () => {
    expect(styles).toMatch(
      /scroll-padding-top:\s*calc\(var\(--topbar-h\)\s*\+\s*env\(safe-area-inset-top\)\s*\+\s*1rem\)/,
    );
  });
});
