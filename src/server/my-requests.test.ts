import { describe, expect, it } from "vitest";
import { cancelledText, firstSteps, rescheduledText, validNewDate } from "./my-requests";

describe("request progress for the guest", () => {
  it("keeps the first time each status was reached, in time order", () => {
    expect(
      firstSteps([
        { status: "new", at: "2026-10-12T10:00:00Z" },
        { status: "in_progress", at: "2026-10-12T10:05:00Z" },
        { status: "new", at: "2026-10-12T10:07:00Z" },
        { status: "in_progress", at: "2026-10-12T10:09:00Z" },
        { status: "closed", at: "2026-10-13T09:00:00Z" },
      ]),
    ).toEqual([
      { status: "new", at: "2026-10-12T10:00:00.000Z" },
      { status: "in_progress", at: "2026-10-12T10:05:00.000Z" },
      { status: "closed", at: "2026-10-13T09:00:00.000Z" },
    ]);
  });
  it("ignores unknown statuses", () => {
    expect(firstSteps([{ status: "spam", at: "2026-10-12T10:00:00Z" }])).toEqual([]);
  });
});

describe("guest changes to an open request", () => {
  const lead = {
    id: "x",
    name: "Иван",
    tg_username: "ivan",
    profile_name: "Алиса",
    city: "Москва",
    date: "2026-10-21",
    status: "in_progress",
  } as never;

  it("accepts a new date from today (Moscow time) up to a year ahead", () => {
    // 22:30 UTC on the 20th is already the 21st in Moscow.
    const now = new Date("2026-10-20T22:30:00Z");
    expect(validNewDate("2026-10-20", now)).toBe(false);
    expect(validNewDate("2026-10-21", now)).toBe(true);
    expect(validNewDate("2027-10-21", now)).toBe(true);
    expect(validNewDate("2027-10-22", now)).toBe(false);
    expect(validNewDate("2026-02-30", now)).toBe(false);
    expect(validNewDate("завтра", now)).toBe(false);
  });

  it("tells managers what changed, with guest text escaped", () => {
    const moved = rescheduledText(lead, "2026-10-21", "2026-10-25");
    expect(moved).toContain("Гость перенёс заявку");
    expect(moved).toContain("Иван (@ivan)");
    expect(moved).toContain("проверьте, свободна ли модель");
    const cancelled = cancelledText(lead, "<i>дела</i>");
    expect(cancelled).toContain("Гость отменил заявку");
    expect(cancelled).toContain("&lt;i&gt;дела&lt;/i&gt;");
    expect(cancelledText(lead, "")).not.toContain("Причина");
  });
});
