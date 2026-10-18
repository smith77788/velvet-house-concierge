import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, doublePressDetector, parsePrefs } from "./privacy-shield";

describe("privacy shield prefs", () => {
  it("falls back to defaults on missing or broken storage", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("{oops")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{"veil":"yes"}')).toEqual(DEFAULT_PREFS);
  });
  it("keeps saved booleans", () => {
    expect(parsePrefs('{"veil":false,"blurPhotos":true}')).toEqual({
      veil: false,
      blurPhotos: true,
      discreetTab: false,
    });
    expect(parsePrefs('{"discreetTab":true}').discreetTab).toBe(true);
  });
  it("veils the app switcher by default, photos stay sharp", () => {
    expect(DEFAULT_PREFS).toEqual({ veil: true, blurPhotos: false, discreetTab: false });
  });
});

describe("double Esc", () => {
  it("fires on the second Esc inside the window only", () => {
    const d = doublePressDetector(600);
    expect(d("Escape", 0)).toBe(false);
    expect(d("Escape", 400)).toBe(true);
    expect(d("Escape", 500)).toBe(false);
    expect(d("Escape", 1500)).toBe(false);
  });
  it("another key in between resets it", () => {
    const d = doublePressDetector(600);
    d("Escape", 0);
    expect(d("a", 100)).toBe(false);
    expect(d("Escape", 200)).toBe(false);
  });
});
