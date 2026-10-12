import { afterEach, describe, expect, it, vi } from "vitest";
import { INTRO_SPLASH_SCRIPT, introSplash } from "./intro-splash";

describe("intro splash", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("ships as a self-contained inline script", () => {
    expect(() => new Function(INTRO_SPLASH_SCRIPT)).not.toThrow();
    expect(INTRO_SPLASH_SCRIPT).not.toMatch(/<\/script/i);
  });

  const stubPage = (navigator: object, stored: string | null) => {
    const createElement = vi.fn();
    vi.stubGlobal("document", { documentElement: {}, createElement });
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", navigator);
    const storage = { getItem: () => stored, setItem: vi.fn() };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    return { createElement, storage };
  };

  it("stays out of the way of automation and crawlers", () => {
    for (const nav of [
      { webdriver: true, userAgent: "Mozilla/5.0" },
      { webdriver: false, userAgent: "Googlebot/2.1" },
    ]) {
      const { createElement, storage } = stubPage(nav, null);
      introSplash();
      expect(createElement).not.toHaveBeenCalled();
      expect(storage.setItem).not.toHaveBeenCalled();
    }
  });

  it("plays only once", () => {
    const { createElement } = stubPage({ webdriver: false, userAgent: "Mozilla/5.0" }, "1");
    introSplash();
    expect(createElement).not.toHaveBeenCalled();
  });
});
