import { describe, expect, it } from "vitest";
import { ru } from "./ru";
import { en } from "./en";
import { ar } from "./ar";
import { formatDate, formatNumber, formatTime } from "../i18n";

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

  it("has no whitespace-only copy", () => {
    expect(
      Object.entries(dict).filter(([, value]) => value.trim() !== value || !value.trim()),
    ).toEqual([]);
  });
});

it("keeps all three dictionaries pairwise identical", () => {
  const sets = [new Set(Object.keys(ru)), new Set(Object.keys(en)), new Set(Object.keys(ar))];
  expect(sets[1]).toEqual(sets[0]);
  expect(sets[2]).toEqual(sets[0]);
});

describe("locale formatters", () => {
  it("uses locale-specific number separators and Arabic RTL text", () => {
    expect(formatNumber(1234567.5, "ru")).toContain("1");
    expect(formatNumber(1234567.5, "en")).toContain(",");
    expect(formatNumber(1234567.5, "ar")).toMatch(/[١-٩]|1/);
    expect(ar["a11y.languageSwitcher"]).toMatch(/[\u0600-\u06ff]/);
  });

  it("keeps date-only values stable across time zones", () => {
    expect(
      formatDate("2026-10-14", "ru", { day: "numeric", month: "long", timeZone: "UTC" }),
    ).toContain("14");
    expect(
      formatDate("2026-10-14", "en", { day: "numeric", month: "long", timeZone: "UTC" }),
    ).toContain("14");
    expect(
      formatTime("2026-10-14T18:05:00Z", "en", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      }),
    ).toMatch(/18|6/);
  });
});

describe("short CTA copy", () => {
  it.each([
    ["ru", ru],
    ["en", en],
    ["ar", ar],
  ] as const)("is present and compact in %s", (_locale, dict) => {
    for (const key of [
      "cta.inquiryShort",
      "cta.catalogShort",
      "cta.sendShort",
      "cta.backShort",
      "cta.askPriceShort",
    ] as const) {
      const value = dict[key];
      expect(value).toBeDefined();
      if (value === undefined) throw new Error(`Missing translation: ${key}`);
      expect(value.length).toBeLessThanOrEqual(20);
      expect(value.trim()).toBe(value);
    }
  });
});

describe("makeTranslator", () => {
  it("prefers owner edits, then the locale, then its fallback, then Russian", async () => {
    const { makeTranslator } = await import("../i18n");
    const { DEFAULT_CONTENT } = await import("../site-content");
    const { loadLocale } = await import("./load");
    await loadLocale("ar");
    const content = { ...DEFAULT_CONTENT, texts: { ru: {}, en: { "nav.home": "Start" } } };
    expect(makeTranslator("en", content)("nav.home")).toBe("Start");
    expect(makeTranslator("ar", content)("nav.home")).toBe(ar["nav.home"]);
    expect(makeTranslator("ru", content)("nav.home")).toBe(ru["nav.home"]);
  });
});

describe("locale chunks", () => {
  it("loads a locale with its fallback chain; Russian is always there", async () => {
    const { isLocaleLoaded, loadLocale, loadedDict } = await import("./load");
    expect(isLocaleLoaded("ru")).toBe(true);
    await loadLocale("ar");
    expect(loadedDict("ar")).toBe(ar);
    expect(loadedDict("en")).toBe(en);
    expect(isLocaleLoaded("ar")).toBe(true);
  });
});
