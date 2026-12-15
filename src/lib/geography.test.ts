import { afterEach, describe, expect, it } from "vitest";
import {
  CITIES,
  COUNTRIES,
  DEFAULT_CITY_IMAGE,
  applyGeography,
  cityImage,
  cityName,
  countryName,
  getCity,
} from "./cities";
import {
  cityFromDraft,
  countryCode,
  defaultRuIn,
  parseGeography,
  slugify,
  transliterate,
} from "./geography";
import { resolveCity } from "@/bot/parser";

afterEach(() => applyGeography({ countries: [], cities: [] }));

describe("owner geography", () => {
  it("derives a full city from a Russian name and a country", () => {
    const c = cityFromDraft({ ru: "Нячанг", country: "VN" });
    expect(c.slug).toBe("nyachang");
    expect(c.en).toBe("Nyachang");
    expect(c.ruIn).toBe("в Нячанге");
    expect(c.introRu).toContain("в Нячанге");
    expect(c.ar).toBe("Nyachang");
  });

  it("builds a natural Russian heading form", () => {
    expect(defaultRuIn("Стамбул")).toBe("в Стамбуле");
    expect(defaultRuIn("Прага")).toBe("в Праге");
    expect(defaultRuIn("Анталья")).toBe("в Анталье");
    expect(defaultRuIn("Казань")).toBe("в Казани");
    expect(defaultRuIn("Сочи")).toBe("в Сочи");
    expect(defaultRuIn("Нижний Новгород")).toBe("в городе Нижний Новгород");
  });

  it("transliterates and slugifies", () => {
    expect(transliterate("Санкт-Петербург")).toBe("Sankt-Peterburg");
    expect(slugify("Ханты-Мансийск")).toBe("khanty-mansiysk");
    expect(slugify("Paris")).toBe("paris");
  });

  it("picks a free country code", () => {
    expect(countryCode("Turkey", ["RU", "AE", "TH"])).toBe("TU");
    expect(countryCode("Turkey", ["TU"])).toBe("TR");
  });

  it("merges new countries and cities in place and can undo them", () => {
    const before = CITIES.length;
    const ref = CITIES;
    const city = cityFromDraft({
      ru: "Стамбул",
      en: "Istanbul",
      ruIn: "в Стамбуле",
      country: "TU",
    });
    applyGeography({
      countries: [{ code: "TU", ru: "Турция", en: "Turkey", ar: "Turkey" }],
      cities: [city],
    });
    expect(CITIES).toBe(ref);
    expect(CITIES.length).toBe(before + 1);
    expect(getCity("istanbul")?.ru).toBe("Стамбул");
    expect(cityName("istanbul", "en")).toBe("Istanbul");
    expect(countryName("TU", "ru")).toBe("Турция");
    expect(resolveCity("Стамбул")).toBe("istanbul");
    applyGeography({ countries: [], cities: [] });
    expect(CITIES.length).toBe(before);
    expect(COUNTRIES.TU).toBeUndefined();
  });

  it("never lets an owner entry replace a built-in city or orphan a city", () => {
    const fake = { ...cityFromDraft({ ru: "Москва-2", country: "RU" }), slug: "moscow" };
    const orphan = cityFromDraft({ ru: "Где-то", country: "ZZ" });
    applyGeography({ countries: [], cities: [fake, orphan] });
    expect(getCity("moscow")?.ru).toBe("Москва");
    expect(getCity(orphan.slug)).toBeUndefined();
  });

  it("ignores broken stored data", () => {
    expect(parseGeography("{oops")).toEqual({ countries: [], cities: [], covers: {} });
    expect(parseGeography(JSON.stringify({ cities: [{ slug: "BAD SLUG" }] }))).toEqual({
      countries: [],
      cities: [],
      covers: {},
    });
  });
});

describe("city covers", () => {
  it("gives every built-in city its own illustration", () => {
    for (const c of CITIES) expect(cityImage(c.slug)).toBe(`/cities/${c.slug}.svg`);
  });

  it("puts the owner's photo over the illustration, and back when it is removed", () => {
    applyGeography({ countries: [], cities: [], covers: { moscow: "/uploads/a1.webp" } });
    expect(cityImage("moscow")).toBe("/uploads/a1.webp");
    expect(cityImage("dubai")).toBe("/cities/dubai.svg");
    applyGeography({ countries: [], cities: [] });
    expect(cityImage("moscow")).toBe("/cities/moscow.svg");
  });

  it("gives an owner's city the shared picture until a photo is uploaded", () => {
    const city = cityFromDraft({ ru: "Стамбул", country: "RU" });
    applyGeography({ countries: [], cities: [city] });
    expect(cityImage(city.slug)).toBe(DEFAULT_CITY_IMAGE);
    applyGeography({ countries: [], cities: [city], covers: { [city.slug]: "/uploads/b.webp" } });
    expect(cityImage(city.slug)).toBe("/uploads/b.webp");
  });

  it("keeps good covers and drops broken ones when reading settings", () => {
    const g = parseGeography(
      JSON.stringify({
        countries: [],
        cities: [],
        covers: {
          moscow: "/uploads/x.webp",
          dubai: "https://example.com/dubai.jpg",
          sochi: "javascript:alert(1)",
          kazan: "/uploads/../secret",
          "Bad Slug": "/uploads/y.webp",
        },
      }),
    );
    expect(g.covers).toEqual({
      moscow: "/uploads/x.webp",
      dubai: "https://example.com/dubai.jpg",
    });
    expect(parseGeography(JSON.stringify({ countries: [], cities: [] })).covers).toEqual({});
  });
});
