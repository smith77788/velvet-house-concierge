import { describe, expect, it } from "vitest";
import { cityClock, clockDiffLabel, cityOffsetMinutes, parseUtcOffset } from "./city-time";

describe("city time", () => {
  it("reads fixed offsets in the stored formats", () => {
    expect(parseUtcOffset("GMT+3")).toBe(180);
    expect(parseUtcOffset("UTC+5:30")).toBe(330);
    expect(parseUtcOffset("GMT-04:00")).toBe(-240);
    expect(parseUtcOffset("GMT")).toBe(0);
    expect(parseUtcOffset("Asia/Dubai")).toBeNull();
    expect(parseUtcOffset("GMT+25")).toBeNull();
  });

  it("falls back to IANA zones and rejects unknown ones", () => {
    const now = new Date("2026-01-15T12:00:00Z");
    expect(cityOffsetMinutes("Asia/Dubai", now)).toBe(240);
    expect(cityOffsetMinutes("Europe/London", new Date("2026-07-15T12:00:00Z"))).toBe(60);
    expect(cityOffsetMinutes("Mars/Olympus", now)).toBeNull();
    expect(cityOffsetMinutes("somewhere", now)).toBeNull();
  });

  it("computes the city's clock and the difference from the viewer", () => {
    const now = new Date("2026-10-15T20:04:00Z");
    expect(cityClock("GMT+4", now, 180)).toEqual({ time: "00:04", hour: 0, diffMinutes: 60 });
    expect(cityClock("GMT+3", now, 180)).toEqual({ time: "23:04", hour: 23, diffMinutes: 0 });
    expect(cityClock("bad", now, 0)).toBeNull();
  });

  it("labels the difference in every locale", () => {
    expect(clockDiffLabel(120, "ru")).toBe("на 2 ч впереди вас");
    expect(clockDiffLabel(-90, "en")).toBe("1:30 h behind you");
    expect(clockDiffLabel(0, "ar")).toBe("نفس توقيتك");
  });
});
