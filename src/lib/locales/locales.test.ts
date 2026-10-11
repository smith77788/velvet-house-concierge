import { describe, expect, it } from "vitest";
import { ru } from "./ru";
import { en } from "./en";
import { ar } from "./ar";

const SOURCE = Object.keys(ru);
const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

describe.each([
  ["en", en],
  ["ar", ar],
] as const)("%s dictionary", (_name, dict) => {
  const keys = Object.keys(dict);

  it("has every Russian key", () => {
    expect(SOURCE.filter((k) => !keys.includes(k))).toEqual([]);
  });

  it("has no keys the Russian source lacks", () => {
    expect(keys.filter((k) => !SOURCE.includes(k))).toEqual([]);
  });

  it("contains no Cyrillic text and no empty strings", () => {
    const bad = Object.entries(dict).filter(([, v]) => !v?.trim() || /[\u0400-\u04FF]/.test(v));
    expect(bad).toEqual([]);
  });

  it("keeps the same {placeholders} as Russian", () => {
    const bad = Object.entries(dict).filter(
      ([k, v]) => placeholders(v ?? "").join() !== placeholders(ru[k as keyof typeof ru]).join(),
    );
    expect(bad).toEqual([]);
  });
});

describe("makeTranslator", () => {
  it("prefers owner edits, then the locale, then its fallback, then Russian", async () => {
    const { makeTranslator } = await import("../i18n");
    const { DEFAULT_CONTENT } = await import("../site-content");
    const content = { ...DEFAULT_CONTENT, texts: { ru: {}, en: { "nav.home": "Start" } } };
    expect(makeTranslator("en", content)("nav.home")).toBe("Start");
    expect(makeTranslator("ar", content)("nav.home")).toBe(ar["nav.home"]);
    expect(makeTranslator("ru", content)("nav.home")).toBe(ru["nav.home"]);
  });
});
