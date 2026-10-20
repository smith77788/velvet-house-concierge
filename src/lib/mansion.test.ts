import { describe, expect, it } from "vitest";
import {
  MAX_DOORS,
  VISITED_MAX,
  arrangeDoors,
  mansionLang,
  nightWingOpen,
  rememberVisit,
  tiltShift,
  timePhase,
} from "./mansion";
import type { ProfileRow } from "./profiles";

const p = (id: string, closed = false) =>
  ({ id, name: id, age: 25, closed }) as unknown as ProfileRow;

describe("mansion", () => {
  it("lives by the clock", () => {
    expect([4, 5, 9, 10, 17, 18, 21, 22, 23, 0].map(timePhase)).toEqual([
      "night",
      "dawn",
      "dawn",
      "day",
      "day",
      "evening",
      "evening",
      "night",
      "night",
      "night",
    ]);
    expect(timePhase(-1)).toBe("night");
    expect(nightWingOpen(23)).toBe(true);
    expect(nightWingOpen(12)).toBe(false);
  });

  it("puts favourites first and opened doors last, keeps the night wing for the night", () => {
    const ranked = [p("a"), p("b"), p("c"), p("d"), p("n", true)];
    const day = arrangeDoors(ranked, { visited: ["a"], favorites: ["c"], hour: 12 });
    expect(day.hall.map((d) => d.profile.id)).toEqual(["c", "b", "d", "a"]);
    expect(day.hall.find((d) => d.profile.id === "a")?.visited).toBe(true);
    expect(day.nightWing).toEqual([]);
    const night = arrangeDoors(ranked, { visited: [], favorites: [], hour: 23 });
    expect(night.nightWing.map((d) => d.profile.id)).toEqual(["n"]);
    const many = arrangeDoors(
      Array.from({ length: 30 }, (_, i) => p(`x${i}`)),
      { visited: [], favorites: [], hour: 12 },
    );
    expect(many.hall).toHaveLength(MAX_DOORS);
  });

  it("moves near layers more than far ones and never past the limit", () => {
    const base = { beta: 40, gamma: 0 };
    const far = tiltShift({ beta: 40, gamma: 15 }, base, 0.25);
    const near = tiltShift({ beta: 40, gamma: 15 }, base, 1);
    expect(Math.abs(near.x)).toBeGreaterThan(Math.abs(far.x));
    expect(tiltShift({ beta: 180, gamma: -90 }, base, 1, 28)).toEqual({ x: 28, y: -28 });
    expect(tiltShift(base, base, 1)).toEqual({ x: -0, y: -0 });
  });

  it("remembers opened doors, newest first, bounded", () => {
    expect(rememberVisit(["a", "b"], "b")).toEqual(["b", "a"]);
    const long = Array.from({ length: VISITED_MAX }, (_, i) => `id${i}`);
    expect(rememberVisit(long, "new")).toHaveLength(VISITED_MAX);
    expect(mansionLang("ar")).toBe("ar");
    expect(mansionLang("de")).toBe("en");
  });
});

describe("mansion wings", () => {
  it("opens the gallery from Gold and the study only for Black", async () => {
    const { wingAccess, freshDoors, arrangeDoors } = await import("./mansion");
    expect(wingAccess(null)).toEqual({ gallery: false, cabinet: false });
    expect(wingAccess("silver")).toEqual({ gallery: false, cabinet: false });
    expect(wingAccess("gold")).toEqual({ gallery: true, cabinet: false });
    expect(wingAccess("black")).toEqual({ gallery: true, cabinet: true });
    const now = Date.parse("2026-10-20T12:00:00Z");
    const mk = (id: string, daysAgo: number | null) =>
      ({
        id,
        name: id,
        age: 25,
        updatedAt: daysAgo === null ? null : new Date(now - daysAgo * 86_400_000).toISOString(),
      }) as unknown as import("./profiles").ProfileRow;
    const { all } = arrangeDoors([mk("old", 30), mk("a", 2), mk("b", 1), mk("none", null)], {
      visited: [],
      favorites: [],
      hour: 12,
    });
    expect(freshDoors(all, now).map((d) => d.profile.id)).toEqual(["b", "a"]);
  });
});
