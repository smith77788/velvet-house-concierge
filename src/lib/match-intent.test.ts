import { describe, expect, it } from "vitest";
import { countMatches, intentToSearch } from "./match-intent";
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
  it("builds catalogue search params without empty filters", () => {
    expect(intentToSearch({ city: "all", date: "", budget: "", services: [] })).toEqual({});
    expect(
      intentToSearch({
        city: "dubai",
        date: "2026-10-16",
        budget: "до 50 000 ₽",
        services: ["business-events"],
      }),
    ).toEqual({ city: "dubai", date: "2026-10-16" });
  });

  it("counts matches in the city and travellers from elsewhere", () => {
    const list = [
      row("a", "moscow", ["Русский", "Английский"]),
      row("b", "moscow", ["Русский"], { availability: "unavailable" }),
      row("c", "dubai", ["Английский"], { travelAvailable: true }),
      row("d", "sochi", ["Русский"], { travelAvailable: true }),
    ];
    expect(countMatches(list, { city: "moscow" })).toEqual({ here: 1, travel: 2 });
    expect(countMatches(list, { city: "all" })).toEqual({ here: 3, travel: 0 });
  });
});
