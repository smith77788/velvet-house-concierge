import { describe, expect, it } from "vitest";
import { RECENT_MAX, parseRecent, pushRecent } from "./recent";

describe("recently viewed", () => {
  it("moves a reopened profile to the front without duplicates", () => {
    expect(pushRecent(["b", "a"], "a")).toEqual(["a", "b"]);
    expect(pushRecent([], "a")).toEqual(["a"]);
  });

  it("keeps only the newest entries", () => {
    let list: string[] = [];
    for (let i = 0; i < RECENT_MAX + 5; i++) list = pushRecent(list, `p${i}`);
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0]).toBe(`p${RECENT_MAX + 4}`);
  });

  it("survives corrupted storage", () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent("{oops")).toEqual([]);
    expect(parseRecent('{"a":1}')).toEqual([]);
    expect(parseRecent(JSON.stringify(["a", 3, "", "a", "x".repeat(200), "b"]))).toEqual([
      "a",
      "b",
    ]);
  });
});
