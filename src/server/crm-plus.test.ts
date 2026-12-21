import { describe, expect, it } from "vitest";
import {
  buildTaste,
  crmSettings,
  isOffHours,
  matchScore,
  offHoursText,
  tomorrowAt,
  DEFAULT_OFF_TEXT,
} from "./crm-plus";
import { parseBirthday } from "./crm";

const p = (o: Partial<Parameters<typeof matchScore>[0]> & { id: string }) => ({
  name: o.id,
  age: 25,
  city_slug: "moscow",
  languages: ["ru"],
  interests: [],
  height_cm: 170,
  availability: "available",
  private: false,
  featured: false,
  cover: null,
  ...o,
});

describe("client taste", () => {
  it("weighs requests over saves over views and ignores offers", () => {
    const t = buildTaste([
      { ...p({ id: "a", city_slug: "dubai", age: 24 }), kind: "inquiry" },
      { ...p({ id: "b", city_slug: "moscow", age: 30 }), kind: "view" },
      { ...p({ id: "c", city_slug: "paris", age: 40 }), kind: "offered" },
    ]);
    expect(t.signals).toBe(2);
    expect(t.cities[0].slug).toBe("dubai");
    expect(t.seen).toEqual(["a", "b"]);
    expect(t.age).toEqual({ min: 24, max: 30, avg: 25 });
  });

  it("scores a close match higher than a far one", () => {
    const t = buildTaste([
      {
        ...p({ id: "a", city_slug: "dubai", age: 24, interests: ["yoga", "art"] }),
        kind: "favorite",
      },
    ]);
    const near = matchScore(p({ id: "x", city_slug: "dubai", age: 25, interests: ["yoga"] }), t);
    const far = matchScore(p({ id: "y", city_slug: "paris", age: 40 }), t);
    expect(near).toBeGreaterThan(far);
    expect(near).toBeLessThanOrEqual(100);
  });

  it("falls back to the client's city without history", () => {
    const t = buildTaste([]);
    expect(matchScore(p({ id: "x", city_slug: "dubai" }), t, "dubai")).toBeGreaterThan(
      matchScore(p({ id: "y", city_slug: "moscow" }), t, "dubai"),
    );
  });
});

describe("working hours", () => {
  // 2026-01-01 20:00 UTC = 23:00 in Moscow (UTC+3)
  const at = new Date("2026-01-01T20:00:00Z");
  it("knows when the concierge is off", () => {
    expect(isOffHours("10-23", 3, at)).toBe(true);
    expect(isOffHours("10-23", 3, new Date("2026-01-01T19:59:00Z"))).toBe(false);
    expect(isOffHours("", 3, at)).toBe(false);
    expect(isOffHours("nonsense", 3, at)).toBe(false);
  });
  it("handles hours across midnight", () => {
    expect(isOffHours("18-02", 3, at)).toBe(false);
    expect(isOffHours("18:30–02:00", 3, new Date("2026-01-01T06:00:00Z"))).toBe(true);
  });
  it("recognizes the same long dash as the Mini App", () => {
    const hours = "10:30 — 22:00";
    expect(isOffHours(hours, 3, new Date("2026-01-01T07:29:00Z"))).toBe(true);
    expect(isOffHours(hours, 3, new Date("2026-01-01T07:30:00Z"))).toBe(false);
    expect(isOffHours(hours, 3, new Date("2026-01-01T19:00:00Z"))).toBe(true);
  });

  it("does not derive a closing interval from malformed clock components", () => {
    expect(isOffHours("08:75-22", 3, new Date("2026-01-01T06:00:00Z"))).toBe(false);
    expect(isOffHours("25-04", 3, at)).toBe(false);
  });

  it("reads settings with defaults", () => {
    const s = crmSettings({ crm_sla_minutes: "5", crm_tz_offset: "" });
    expect(s).toMatchObject({ slaMinutes: 5, tzOffset: 3, revisitDays: 30, hours: "" });
    expect(crmSettings({ crm_sla_minutes: "0" }).slaMinutes).toBe(0);
    expect(offHoursText(s, "en")).not.toBe(DEFAULT_OFF_TEXT);
    expect(offHoursText(s, "ru")).toBe(DEFAULT_OFF_TEXT);
    expect(offHoursText({ ...s, offText: "Свой текст" }, "en")).toBe("Свой текст");
  });
});

describe("dates", () => {
  it("finds tomorrow in the concierge's time zone", () => {
    expect(tomorrowAt(3, new Date("2026-02-28T22:00:00Z"))).toEqual({
      month: 3,
      day: 2,
      year: 2026,
    });
    expect(tomorrowAt(3, new Date("2026-12-31T10:00:00Z"))).toEqual({
      month: 1,
      day: 1,
      year: 2027,
    });
  });
  it("parses birthdays in common formats", () => {
    expect(parseBirthday("31.05.1990")).toBe("1990-05-31");
    expect(parseBirthday("1990-05-31")).toBe("1990-05-31");
    expect(parseBirthday("31/05/1990")).toBe("1990-05-31");
    expect(parseBirthday("31.02.1990")).toBeNull();
    expect(parseBirthday("завтра")).toBeNull();
  });
});
