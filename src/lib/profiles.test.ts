import { describe, expect, it } from "vitest";
import { filterProfiles, PLACEHOLDER_PROFILES } from "./profiles";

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
});
