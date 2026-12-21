import { describe, expect, it } from "vitest";
import { conciergeStatus, conciergeStatusLabel, parseHours } from "./concierge-hours";

describe("concierge working hours", () => {
  const at = (iso: string) => new Date(iso);

  it("reads the usual ways of writing hours", () => {
    expect(parseHours("10-23")).toEqual({ from: 600, to: 1380 });
    expect(parseHours("10:00 – 22:00")).toEqual({ from: 600, to: 1320 });
    expect(parseHours("18:00-04:30")).toEqual({ from: 1080, to: 270 });
    expect(parseHours("круглосуточно")).toBeNull();
    expect(parseHours("10-10")).toBeNull();
  });

  it.each(["08:75-22", "08-22:75", "24:00-04", "25-04", "00-24:01"])(
    "rejects malformed clock components: %s",
    (hours) => expect(parseHours(hours)).toBeNull(),
  );

  it("keeps an explicit 24:00 closing boundary", () => {
    expect(parseHours("00-24:00")).toEqual({ from: 0, to: 1440 });
    expect(conciergeStatus("00-24:00", 3, at("2026-10-23T20:59:00Z")).open).toBe(true);
  });

  it("is honest about night hours in Moscow", () => {
    // 13:00 and 03:00 Moscow time.
    expect(conciergeStatus("10:00 – 22:00", 3, at("2026-10-23T10:00:00Z"))).toEqual({ open: true });
    expect(conciergeStatus("10:00 – 22:00", 3, at("2026-10-23T00:00:00Z"))).toEqual({
      open: false,
      opensAt: "10:00",
    });
    // Overnight shift: open at 01:00, closed at 12:00.
    expect(conciergeStatus("18-04", 3, at("2026-10-22T22:00:00Z")).open).toBe(true);
    expect(conciergeStatus("18-04", 3, at("2026-10-23T09:00:00Z")).open).toBe(false);
    // No hours set: nothing to contradict.
    expect(conciergeStatus("", 3, at("2026-10-23T00:00:00Z")).open).toBe(true);
  });

  it("labels the header in the guest's language", () => {
    expect(conciergeStatusLabel({ open: true }, "ru", "На связи")).toBe("На связи");
    expect(conciergeStatusLabel({ open: false, opensAt: "10:00" }, "ru", "На связи")).toBe(
      "Ответим с 10:00",
    );
    expect(conciergeStatusLabel({ open: false, opensAt: "10:00" }, "en", "Online")).toBe(
      "Replies from 10:00",
    );
  });
});
