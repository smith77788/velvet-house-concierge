import { describe, expect, it } from "vitest";
import { nextRadioIndex, radioTabIndex } from "./radio-group";

describe("nextRadioIndex", () => {
  it("moves forward and wraps with ArrowRight/ArrowDown", () => {
    expect(nextRadioIndex("ArrowRight", 0, 3)).toBe(1);
    expect(nextRadioIndex("ArrowDown", 2, 3)).toBe(0);
  });
  it("moves back and wraps with ArrowLeft/ArrowUp", () => {
    expect(nextRadioIndex("ArrowLeft", 0, 3)).toBe(2);
    expect(nextRadioIndex("ArrowUp", 1, 3)).toBe(0);
  });
  it("swaps Left/Right in RTL but keeps Up/Down", () => {
    expect(nextRadioIndex("ArrowLeft", 0, 3, true)).toBe(1);
    expect(nextRadioIndex("ArrowRight", 0, 3, true)).toBe(2);
    expect(nextRadioIndex("ArrowDown", 0, 3, true)).toBe(1);
  });
  it("jumps with Home/End and ignores other keys", () => {
    expect(nextRadioIndex("Home", 2, 3)).toBe(0);
    expect(nextRadioIndex("End", 0, 3)).toBe(2);
    expect(nextRadioIndex("Tab", 0, 3)).toBeNull();
    expect(nextRadioIndex("ArrowRight", 0, 0)).toBeNull();
  });
});

describe("radioTabIndex", () => {
  it("keeps only the checked radio tabbable", () => {
    expect(radioTabIndex(true, 2, true)).toBe(0);
    expect(radioTabIndex(false, 0, true)).toBe(-1);
  });
  it("falls back to the first radio when nothing is checked", () => {
    expect(radioTabIndex(false, 0, false)).toBe(0);
    expect(radioTabIndex(false, 1, false)).toBe(-1);
  });
});
