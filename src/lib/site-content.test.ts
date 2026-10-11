import { describe, expect, it } from "vitest";
import {
  applyBrand,
  contentFromSettings,
  isContentSettingKey,
  keysInSection,
  TEXT_SECTIONS,
  telegramUrl,
  whatsappUrl,
} from "./site-content";
import { ru } from "./locales/ru";

describe("site content", () => {
  it("keeps only known, non-empty text overrides", () => {
    const c = contentFromSettings({
      "t:ru:home.h1a": "Свой заголовок",
      "t:en:home.h1a": "",
      "t:ru:nope": "x",
      brand_name: "Golden Dolls",
    });
    expect(c.texts.ru["home.h1a"]).toBe("Свой заголовок");
    expect(c.texts.en["home.h1a"]).toBeUndefined();
    expect(Object.keys(c.texts.ru)).toEqual(["home.h1a"]);
    expect(c.brand.name).toBe("Golden Dolls");
    expect(c.brand.taglineRu.length).toBeGreaterThan(0);
  });

  it("only brand and known text keys are writable", () => {
    expect(isContentSettingKey("brand_name")).toBe(true);
    expect(isContentSettingKey("t:en:home.h1a")).toBe(true);
    expect(isContentSettingKey("t:de:home.h1a")).toBe(false);
    expect(isContentSettingKey("t:ru:nope")).toBe(false);
    expect(isContentSettingKey("BOT_TOKEN")).toBe(false);
  });

  it("every text belongs to exactly one section", () => {
    const all = TEXT_SECTIONS.flatMap((s) => keysInSection(s.id));
    expect(all.length).toBe(Object.keys(ru).length);
    expect(new Set(all).size).toBe(all.length);
  });

  it("renames the brand inside texts", () => {
    expect(applyBrand("Почему Velvet House", "Golden Dolls")).toBe("Почему Golden Dolls");
    expect(applyBrand("Почему Velvet House", "")).toBe("Почему RASPUTIN");
  });

  it("turns contact shorthands into links", () => {
    expect(telegramUrl("@manager")).toBe("https://t.me/manager");
    expect(telegramUrl("t.me/manager")).toBe("https://t.me/manager");
    expect(whatsappUrl("+971 50 123-45-67")).toBe("https://wa.me/971501234567");
    expect(whatsappUrl("https://wa.me/1")).toBe("https://wa.me/1");
  });
});

describe("normalizeSiteUrl", () => {
  it("accepts a bare domain and trims trailing slashes", async () => {
    const { normalizeSiteUrl } = await import("./site");
    expect(normalizeSiteUrl("rasputin.up.railway.app")).toBe("https://rasputin.up.railway.app");
    expect(normalizeSiteUrl(" https://a.example/ ")).toBe("https://a.example");
    expect(normalizeSiteUrl("http://localhost:3000")).toBe("http://localhost:3000");
    expect(normalizeSiteUrl("  ")).toBeUndefined();
  });
});
