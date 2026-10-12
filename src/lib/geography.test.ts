import { afterEach, describe, expect, it } from "vitest";
import { CITIES, COUNTRIES, applyGeography, cityName, countryName, getCity } from "./cities";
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
    expect(parseGeography("{oops")).toEqual({ countries: [], cities: [] });
    expect(parseGeography(JSON.stringify({ cities: [{ slug: "BAD SLUG" }] }))).toEqual({
      countries: [],
      cities: [],
    });
  });
});
