import { describe, expect, it } from "vitest";
import { formatMoscow, parseScheduleTime } from "./schedule-time";

// A fixed reference: 2026-11-23 12:00 UTC = 15:00 Moscow (UTC+3).
const NOW = new Date("2026-11-23T12:00:00Z");

function at(p: ReturnType<typeof parseScheduleTime>): Date {
  if ("error" in p) throw new Error(p.error);
  return p.at;
}

describe("parseScheduleTime", () => {
  it("HH:MM later today stays today (Moscow)", () => {
    // 19:00 MSK = 16:00 UTC, still ahead of 12:00 UTC now.
    expect(at(parseScheduleTime("19:00", NOW)).toISOString()).toBe("2026-11-23T16:00:00.000Z");
  });

  it("HH:MM already past today rolls to tomorrow", () => {
    // 14:00 MSK = 11:00 UTC < now → next day.
    expect(at(parseScheduleTime("14:00", NOW)).toISOString()).toBe("2026-11-24T11:00:00.000Z");
  });

  it("«завтра HH:MM» is the next day", () => {
    expect(at(parseScheduleTime("завтра 09:30", NOW)).toISOString()).toBe(
      "2026-11-24T06:30:00.000Z",
    );
  });

  it("«сегодня HH:MM» keeps today even if earlier is allowed", () => {
    expect(at(parseScheduleTime("сегодня 23:00", NOW)).toISOString()).toBe(
      "2026-11-23T20:00:00.000Z",
    );
  });

  it("DD.MM HH:MM uses this year", () => {
    expect(at(parseScheduleTime("25.12 20:00", NOW)).toISOString()).toBe(
      "2026-12-25T17:00:00.000Z",
    );
  });

  it("a bare DD.MM already past rolls to next year", () => {
    expect(at(parseScheduleTime("01.01 10:00", NOW)).toISOString()).toBe(
      "2027-01-01T07:00:00.000Z",
    );
  });

  it("DD.MM.YYYY HH:MM is explicit", () => {
    expect(at(parseScheduleTime("05.03.2027 08:15", NOW)).toISOString()).toBe(
      "2027-03-05T05:15:00.000Z",
    );
  });

  it("accepts a two-digit year", () => {
    expect(at(parseScheduleTime("05.03.27 08:15", NOW)).toISOString()).toBe(
      "2027-03-05T05:15:00.000Z",
    );
  });

  it("rejects an impossible date", () => {
    expect(parseScheduleTime("31.02 10:00", NOW)).toHaveProperty("error");
  });

  it("rejects a bad time", () => {
    expect(parseScheduleTime("25:61", NOW)).toHaveProperty("error");
    expect(parseScheduleTime("nonsense", NOW)).toHaveProperty("error");
    expect(parseScheduleTime("", NOW)).toHaveProperty("error");
  });

  it("rejects a time in the past and too far ahead", () => {
    expect(parseScheduleTime("01.01.2020 10:00", NOW)).toHaveProperty("error");
    expect(parseScheduleTime("01.01.2099 10:00", NOW)).toHaveProperty("error");
  });

  it("formats Moscow time for confirmations", () => {
    expect(formatMoscow(new Date("2026-11-23T16:00:00Z"))).toBe("23.11.2026, 19:00 МСК");
  });
});
