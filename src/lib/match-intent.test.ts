import { describe, expect, it } from "vitest";
import { countMatches, intentToSearch, whenToDay } from "./match-intent";
import type { ProfileRow } from "./profiles";

const row = (id: string, citySlug: string, languages: string[], extra: Partial<ProfileRow> = {}) =>
  ({
    id,
    citySlug,
    locations: [],
    languages,
    availability: "available",
    travelAvailable: false,
    top: false,
    featured: false,
    ...extra,
  }) as unknown as ProfileRow;

describe("match intent", () => {
  it("maps when-answers to catalogue days", () => {
    // 2026-10-15 is a Thursday.
    expect(whenToDay("today", "2026-10-15")).toBe("2026-10-15");
    expect(whenToDay("tomorrow", "2026-10-15")).toBe("2026-10-16");
    expect(whenToDay("weekend", "2026-10-15")).toBe("2026-10-17");
    expect(whenToDay("weekend", "2026-10-18")).toBe("2026-10-18");
    expect(whenToDay("any", "2026-10-15")).toBeUndefined();
  });

  it("builds catalogue search params without empty filters", () => {
    expect(intentToSearch({ city: "all", when: "any", language: "all" }, "2026-10-15")).toEqual({});
    expect(
      intentToSearch({ city: "dubai", when: "tomorrow", language: "Английский" }, "2026-10-15"),
    ).toEqual({ city: "dubai", date: "2026-10-16", speaks: "Английский" });
  });

  it("counts matches in the city and travellers from elsewhere", () => {
    const list = [
      row("a", "moscow", ["Русский", "Английский"]),
      row("b", "moscow", ["Русский"], { availability: "unavailable" }),
      row("c", "dubai", ["Английский"], { travelAvailable: true }),
      row("d", "sochi", ["Русский"], { travelAvailable: true }),
    ];
    expect(countMatches(list, { city: "moscow", language: "all" })).toEqual({ here: 1, travel: 2 });
    expect(countMatches(list, { city: "moscow", language: "Английский" })).toEqual({
      here: 1,
      travel: 1,
    });
    expect(countMatches(list, { city: "all", language: "all" })).toEqual({ here: 3, travel: 0 });
  });
});
