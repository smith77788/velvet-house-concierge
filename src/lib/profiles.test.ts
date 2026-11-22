import { describe, expect, it } from "vitest";
import {
  filterProfiles,
  matchesSearch,
  PLACEHOLDER_PROFILES,
  swapKeyboardLayout,
} from "./profiles";

describe("filterProfiles ordering", () => {
  it("lists top profiles first, then featured, keeping the server order", () => {
    const list = PLACEHOLDER_PROFILES.map((p, i) => ({ ...p, top: i === 4 || i === 5 }));
    const out = filterProfiles(list);
    expect(out.slice(0, 2).map((p) => p.id)).toEqual([list[4].id, list[5].id]);
    expect(out.slice(2).every((p, i, a) => i === 0 || !p.featured || a[i - 1].featured)).toBe(true);
  });

  it("shows top profiles in the home selection too", () => {
    const list = PLACEHOLDER_PROFILES.map((p) => ({ ...p, featured: false, top: p.id === "p6" }));
    expect(filterProfiles(list, { featuredOnly: true }).map((p) => p.id)).toEqual(["p6"]);
  });

  it("returns a multi-city profile once for every assigned city filter", () => {
    const profile = {
      ...PLACEHOLDER_PROFILES[3],
      locations: [
        { citySlug: "dubai", primary: true, order: 0 },
        { citySlug: "abu-dhabi", primary: false, order: 1 },
      ],
    };
    expect(filterProfiles([profile], { city: "dubai" })).toHaveLength(1);
    expect(filterProfiles([profile], { city: "abu-dhabi" })).toHaveLength(1);
    expect(filterProfiles([profile], { city: "moscow" })).toHaveLength(0);
  });

  it("applies explainable multi-city, language and age constraints together", () => {
    const list = PLACEHOLDER_PROFILES.map((p) => ({ ...p, age: p.id === "p4" ? 25 : p.age }));
    expect(
      filterProfiles(list, {
        citySlugs: ["dubai"],
        languages: ["Английский"],
        age: { min: 24, max: 26 },
      }).map((profile) => profile.id),
    ).toEqual(["p4"]);
  });

  it("excludes a profile only when its requested date is calendar-confirmed busy", () => {
    const profile = { ...PLACEHOLDER_PROFILES[3], id: "dubai-profile" };
    const busyDaysByProfile = new Map([[profile.id, new Set(["2026-10-14"])]]);
    expect(
      filterProfiles([profile], { requestedDay: "2026-10-14", busyDaysByProfile }),
    ).toHaveLength(0);
    expect(
      filterProfiles([profile], { requestedDay: "2026-10-15", busyDaysByProfile }),
    ).toHaveLength(1);
    expect(filterProfiles([profile], { requestedDay: "2026-10-14" })).toHaveLength(1);
  });

  it("honors an explicit zero limit", () => {
    expect(filterProfiles(PLACEHOLDER_PROFILES, { limit: 0 })).toEqual([]);
  });

  it("excludes explicitly unpublished profiles while keeping legacy rows visible", () => {
    const draft = { ...PLACEHOLDER_PROFILES[0], id: "draft", status: "draft" as const };
    expect(filterProfiles([draft, PLACEHOLDER_PROFILES[1]])).toEqual([PLACEHOLDER_PROFILES[1]]);
    expect(filterProfiles([PLACEHOLDER_PROFILES[0]])).toHaveLength(1);
  });
});

describe("catalogue search", () => {
  const [alisa, , sofia, daniela] = PLACEHOLDER_PROFILES;
  it("finds by name regardless of ё and case", () => {
    expect(matchesSearch({ ...alisa, name: "Алёна" }, "алена")).toBe(true);
    expect(matchesSearch(alisa, "АЛИСА")).toBe(true);
  });
  it("finds by city in any language and grammatical form", () => {
    expect(matchesSearch(alisa, "Москве")).toBe(true);
    expect(matchesSearch(alisa, "moscow")).toBe(true);
    expect(matchesSearch(daniela, "Дубай")).toBe(true);
    expect(matchesSearch(sofia, "Дубай")).toBe(false);
  });
  it("needs every word to match: city and language together", () => {
    expect(matchesSearch(daniela, "Дубай арабский")).toBe(true);
    expect(matchesSearch(daniela, "Dubai french")).toBe(false);
    expect(matchesSearch(alisa, "Москва французский")).toBe(true);
  });
  it("finds by interests and keeps the empty query neutral", () => {
    expect(matchesSearch(sofia, "балет")).toBe(true);
    expect(matchesSearch(sofia, "  ")).toBe(true);
    expect(filterProfiles(PLACEHOLDER_PROFILES, { search: "балет" }).map((p) => p.id)).toEqual([
      "p3",
    ]);
  });
});

describe("search help", () => {
  const [alisa] = PLACEHOLDER_PROFILES;
  it("ignores filler words around the criteria", () => {
    expect(matchesSearch(alisa, `${alisa.age} лет`)).toBe(true);
    expect(matchesSearch(alisa, "из Москвы")).toBe(true);
    expect(matchesSearch(alisa, `${alisa.age} years old`)).toBe(true);
  });
  it("retypes a query typed in the wrong keyboard layout", () => {
    expect(swapKeyboardLayout("vjcrdf")).toBe("москва");
    expect(swapKeyboardLayout("ьщысщц")).toBe("moscow");
    expect(swapKeyboardLayout("Москва moscow")).toBeNull();
    expect(swapKeyboardLayout("25")).toBeNull();
  });
});

describe("filterProfiles height band", () => {
  it("keeps only profiles with a height inside the band", () => {
    const rows = [
      { ...PLACEHOLDER_PROFILES[0], id: "h1", heightCm: 160 },
      { ...PLACEHOLDER_PROFILES[0], id: "h2", heightCm: 175 },
      { ...PLACEHOLDER_PROFILES[0], id: "h3", heightCm: null },
    ];
    expect(filterProfiles(rows, { height: { min: 172, max: 250 } }).map((p) => p.id)).toEqual([
      "h2",
    ]);
  });
});
