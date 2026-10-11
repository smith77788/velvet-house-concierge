import { describe, expect, it } from "vitest";
import { ru } from "./locales/ru";
import { en } from "./locales/en";
import { ar } from "./locales/ar";

// Placeholders like {name} must survive translation, or the UI shows a raw
// token (or drops the value) in that language.
const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");

describe("interface dictionaries", () => {
  it("English translates every Russian string (no Russian fallback for EN visitors)", () => {
    expect(Object.keys(ru).filter((k) => !(k in en))).toEqual([]);
  });

  it("Arabic translates every Russian string", () => {
    expect(Object.keys(ru).filter((k) => !(k in ar))).toEqual([]);
  });

  it("has no stray keys and no empty strings", () => {
    for (const dict of [en, ar]) {
      expect(Object.keys(dict).filter((k) => !(k in ru))).toEqual([]);
      expect(Object.entries(dict).filter(([, v]) => !v?.trim())).toEqual([]);
    }
    expect(Object.entries(ru).filter(([, v]) => !v.trim())).toEqual([]);
  });

  it("keeps the same placeholders in every language", () => {
    const bad: string[] = [];
    for (const [k, v] of Object.entries(ru)) {
      for (const [name, dict] of [
        ["en", en],
        ["ar", ar],
      ] as const) {
        const t = (dict as Record<string, string | undefined>)[k];
        if (t !== undefined && placeholders(t) !== placeholders(v)) bad.push(`${name}:${k}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("does not leave Cyrillic in English or Arabic strings", () => {
    const cyr = /[А-Яа-яЁё]/;
    const bad = [
      ...Object.entries(en).filter(([, v]) => cyr.test(v ?? "")),
      ...Object.entries(ar).filter(([, v]) => cyr.test(v ?? "")),
    ].map(([k]) => k);
    expect(bad).toEqual([]);
  });
});
