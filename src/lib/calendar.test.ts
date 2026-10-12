import { describe, expect, it } from "vitest";
import {
  addDays,
  formatDay,
  inHorizon,
  isDayKey,
  monthGrid,
  monthStart,
  nextFreeDay,
  profileAvailableOnDay,
  todayKey,
} from "./calendar";

describe("calendar helpers", () => {
  it("validates day keys", () => {
    expect(isDayKey("2026-10-14")).toBe(true);
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("2026-1-4")).toBe(false);
    expect(isDayKey("x")).toBe(false);
  });

  it("uses the Moscow calendar for today", () => {
    // 22:30 UTC is already the next day in Moscow (UTC+3).
    expect(todayKey(new Date("2026-10-11T22:30:00Z"))).toBe("2026-10-12");
    expect(todayKey(new Date("2026-10-11T20:00:00Z"))).toBe("2026-10-11");
  });

  it("adds days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("checks the horizon", () => {
    expect(inHorizon("2026-10-11", "2026-10-11", 10)).toBe(true);
    expect(inHorizon("2026-10-10", "2026-10-11", 10)).toBe(false);
    expect(inHorizon("2026-10-21", "2026-10-11", 10)).toBe(false);
  });

  it("builds Monday-first month grids", () => {
    expect(monthStart("2026-10-14")).toBe("2026-10-01");
    expect(monthStart("2026-12-14", 1)).toBe("2027-01-01");
    const weeks = monthGrid("2026-10-01"); // 1 Oct 2026 is a Thursday
    expect(weeks[0]).toEqual([
      null,
      null,
      null,
      "2026-10-01",
      "2026-10-02",
      "2026-10-03",
      "2026-10-04",
    ]);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
  });

  it("finds the next free day", () => {
    const busy = new Set(["2026-10-11", "2026-10-12"]);
    expect(nextFreeDay(busy, "2026-10-11")).toBe("2026-10-13");
    expect(nextFreeDay(new Set(["2026-10-11"]), "2026-10-11", 1)).toBeNull();
  });

  it("filters only calendar-confirmed busy dates", () => {
    const busy = new Map([["profile-1", new Set(["2026-10-14"])]]);
    expect(profileAvailableOnDay("profile-1", "2026-10-14", busy)).toBe(false);
    expect(profileAvailableOnDay("profile-1", "2026-10-15", busy)).toBe(true);
    expect(profileAvailableOnDay("unknown", "2026-10-14", busy)).toBe(true);
  });

  it("formats days", () => {
    expect(formatDay("2026-10-14", "ru")).toBe("14 октября");
    expect(formatDay("2026-10-14", "en")).toBe("14 October");
  });
});
