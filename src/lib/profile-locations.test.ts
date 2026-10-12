import { describe, expect, it } from "vitest";
import {
  normalizeProfileLocations,
  profileCitySlugs,
  profileMatchesCity,
} from "./profile-locations";

describe("profile locations", () => {
  it("backfills the legacy primary city when no locations exist", () => {
    expect(normalizeProfileLocations(undefined, "dubai")).toEqual([
      { citySlug: "dubai", primary: true, order: 0 },
    ]);
  });

  it("deduplicates cities and keeps exactly one primary", () => {
    expect(
      normalizeProfileLocations(
        [
          { citySlug: "dubai", primary: false, order: 2 },
          { citySlug: "abu-dhabi", primary: true, order: 1 },
          { citySlug: "dubai", primary: true, order: 0 },
        ],
        "moscow",
      ),
    ).toEqual([
      { citySlug: "abu-dhabi", primary: true, order: 1 },
      { citySlug: "dubai", primary: false, order: 2 },
    ]);
  });

  it("matches a profile once in every assigned city", () => {
    const profile = {
      citySlug: "dubai",
      locations: [{ citySlug: "dubai" }, { citySlug: "abu-dhabi" }],
    };
    expect(profileCitySlugs(profile)).toEqual(["dubai", "abu-dhabi"]);
    expect(profileMatchesCity(profile, "abu-dhabi")).toBe(true);
    expect(profileMatchesCity(profile, "moscow")).toBe(false);
  });
});
