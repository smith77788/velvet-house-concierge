import { describe, expect, it } from "vitest";
import { buildShortlistSearch, cleanIds, parseShortlist, SHORTLIST_MAX } from "./shortlist";

describe("shortlist links", () => {
  it("keeps unique, valid ids in order and caps the list", () => {
    expect(cleanIds(["p1", "p2", "p1", "bad id", "<x>", ""])).toEqual(["p1", "p2"]);
    const many = Array.from({ length: 30 }, (_, i) => `p${i}`);
    expect(cleanIds(many)).toHaveLength(SHORTLIST_MAX);
  });

  it("builds a link valid for a week by default", () => {
    expect(buildShortlistSearch(["p1", "p3"], "2026-10-15")).toEqual({
      ids: "p1,p3",
      until: "2026-10-22",
    });
  });

  it("opens through the last day and expires after it", () => {
    const search = { ids: "p1,p3", until: "2026-10-22" };
    expect(parseShortlist(search, "2026-10-22")).toEqual({
      ids: ["p1", "p3"],
      until: "2026-10-22",
      expired: false,
    });
    expect(parseShortlist(search, "2026-10-23").expired).toBe(true);
  });

  it("treats a link without a valid last day as expired", () => {
    expect(parseShortlist({ ids: "p1" }, "2026-10-15").expired).toBe(true);
    expect(parseShortlist({ ids: "p1", until: "2026-02-30" }, "2026-10-15").expired).toBe(true);
  });
});
