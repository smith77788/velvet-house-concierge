import { describe, expect, it } from "vitest";
import { buildIcs, googleCalendarUrl } from "./ics";

describe("calendar export", () => {
  const event = { uid: "lead-42@app", day: "2026-10-17", title: "Встреча", location: "Дубай, ОАЭ" };

  it("builds a discreet all-day event", () => {
    const ics = buildIcs(event, new Date("2026-10-15T17:00:00.000Z"))!;
    expect(ics).toContain("DTSTART;VALUE=DATE:20261017\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20261018\r\n");
    expect(ics).toContain("DTSTAMP:20261015T170000Z\r\n");
    expect(ics).toContain("LOCATION:Дубай\\, ОАЭ\r\n");
    expect(ics).toContain("CLASS:PRIVATE");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
  });

  it("refuses free-text dates", () => {
    expect(buildIcs({ ...event, day: "next Friday" })).toBeNull();
    expect(googleCalendarUrl({ ...event, day: "soon" })).toBeNull();
  });

  it("links to a Google Calendar template", () => {
    const url = new URL(googleCalendarUrl(event)!);
    expect(url.searchParams.get("dates")).toBe("20261017/20261018");
    expect(url.searchParams.get("text")).toBe("Встреча");
  });
});
