import { describe, expect, it } from "vitest";
import { localeFromSearch, localeUrl, pick, ROBOTS_DISALLOW, seo, siteUrl } from "./site";
import { en } from "./locales/en";
import { ar } from "./locales/ar";
import { SEO_COPY } from "./locales/seo";
import { CITIES } from "./cities";

describe("language in the URL", () => {
  it("reads ?lang and ignores unknown values", () => {
    expect(localeFromSearch({ lang: "en" })).toBe("en");
    expect(localeFromSearch({ lang: "ar" })).toBe("ar");
    expect(localeFromSearch({ lang: "xx" })).toBe("ru");
    expect(localeFromSearch({})).toBe("ru");
    expect(localeFromSearch(undefined)).toBe("ru");
  });

  it("keeps Russian on the bare URL and adds ?lang for the others", () => {
    const base = siteUrl();
    expect(localeUrl("/", "ru")).toBe(base);
    expect(localeUrl("/", "ar")).toBe(`${base}/?lang=ar`);
    expect(localeUrl("/cities/dubai", "en")).toBe(`${base}/cities/dubai?lang=en`);
  });
});

describe("seo()", () => {
  it("localizes the title and links every language version", () => {
    const head = seo({ ...SEO_COPY.faq, path: "/faq", locale: "ar" });
    expect(head.meta[0]).toEqual({ title: "الأسئلة الشائعة — TRUMP CURVES" });
    const canonical = head.links.find((l) => l.rel === "canonical");
    expect(canonical?.href).toMatch(/\/faq\?lang=ar$/);
    const langs = head.links.filter((l) => l.rel === "alternate").map((l) => l.hrefLang);
    expect(langs).toEqual(["ru", "en", "ar", "x-default"]);
  });

  it("does not duplicate a brand already present with different casing", () => {
    const head = seo({
      title: "Trump Curves — private catalogue",
      description: "x",
      locale: "en",
    });
    expect(head.meta[0]).toEqual({ title: "Trump Curves — private catalogue" });
  });

  it("does not offer alternates for pages hidden from search", () => {
    const head = seo({ title: "x", description: "y", path: "/book/1", noindex: true });
    expect(head.links.filter((l) => l.rel === "alternate")).toHaveLength(0);
    expect(head.meta).toContainEqual({ name: "robots", content: "noindex, nofollow" });
  });

  it("escapes JSON-LD so it cannot close the script tag", () => {
    const head = seo({ title: "x", description: "y", jsonLd: [{ name: "</script>" }] });
    expect(head.scripts[0].children).not.toContain("</script>");
  });

  it("falls back to English, then Russian, for missing copy", () => {
    expect(pick({ ru: "р", en: "e" }, "ar")).toBe("e");
    expect(pick({ ru: "р" }, "en")).toBe("р");
  });
});

describe("private route discoverability", () => {
  it("keeps account and watchlist URLs out of robots crawl space", () => {
    expect(ROBOTS_DISALLOW).toEqual(
      expect.arrayContaining(["/admin", "/book/", "/me", "/watchlist"]),
    );
  });
});

describe("Arabic", () => {
  it("translates every English interface string", () => {
    const missing = Object.keys(en).filter((k) => !(k in ar));
    expect(missing).toEqual([]);
  });

  it("has a title and description for every page and city", () => {
    for (const page of Object.values(SEO_COPY)) {
      expect(typeof page.title === "object" && page.title.ar).toBeTruthy();
      expect(typeof page.description === "object" && page.description.ar).toBeTruthy();
    }
    for (const c of CITIES) expect(c.ar && c.introAr).toBeTruthy();
  });
});

describe("city FAQ", () => {
  it("names the city in every language", async () => {
    const { cityFaq } = await import("./locales/city-faq");
    for (const c of CITIES)
      for (const [locale, name] of [
        ["ru", c.ruIn],
        ["en", c.en],
        ["ar", c.ar],
      ] as const) {
        const qa = cityFaq(c, locale);
        expect(qa).toHaveLength(4);
        expect(qa[0].q).toContain(name);
      }
  });
});

describe("profile intro for foreign visitors", () => {
  it("builds the line in the visitor's language when the owner wrote Russian", async () => {
    const { profileIntro, isForeignText } = await import("./profile-i18n");
    const p = {
      shortIntro: "Утончённая спутница",
      citySlug: "dubai",
      languages: ["Русский", "Английский"],
    };
    expect(profileIntro(p, "ru")).toBe("Утончённая спутница");
    expect(profileIntro(p, "en")).toBe("Companion in Dubai · speaks Russian and English");
    expect(profileIntro(p, "ar")).toBe("مرافقة في دبي · تتحدث الروسية والإنجليزية");
    expect(profileIntro({ ...p, shortIntro: "" }, "ru")).toBe("");
    expect(isForeignText("Hello", "en")).toBe(false);
  });
});

describe("search snippet length", () => {
  it("keeps every page description short enough to show whole in results", () => {
    for (const [page, copy] of Object.entries(SEO_COPY)) {
      for (const [locale, text] of Object.entries(copy.description)) {
        expect(text.length, `${page}/${locale}`).toBeLessThanOrEqual(170);
      }
    }
  });
});
