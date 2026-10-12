import { describe, expect, it } from "vitest";
import { agencyHour, eveAdminText, eveGuestText, guestHoursNow, nudgeText } from "./reminders";

const lead = {
  name: "Иван <b>",
  tg_username: "ivan_guest",
  profile_name: "Алиса",
  city: "Москва",
  date: "2026-10-17",
};

describe("reminders", () => {
  it("uses agency (Moscow) hours for guest messages", () => {
    expect(agencyHour(new Date("2026-10-11T07:30:00Z"))).toBe(10);
    expect(guestHoursNow(new Date("2026-10-11T07:30:00Z"))).toBe(false);
    expect(guestHoursNow(new Date("2026-10-11T08:00:00Z"))).toBe(true);
    expect(guestHoursNow(new Date("2026-10-11T18:00:00Z"))).toBe(false);
  });

  it("nudges managers with the wait time and escaped guest data", () => {
    const t = nudgeText(lead, 15);
    expect(t).toContain("Заявка ждёт ответа 15 мин");
    expect(t).toContain("Иван &lt;b&gt; (@ivan_guest)");
    expect(t).not.toContain("<b>Иван");
    expect(nudgeText(lead, 60)).toContain("ждёт ответа 1 ч");
  });

  it("reminds about tomorrow with the weekday", () => {
    expect(eveAdminText(lead)).toContain("Завтра, сб, 17 октября");
    expect(eveGuestText("2026-10-17", "ru")).toContain("на завтра, сб, 17 октября");
    expect(eveGuestText("2026-10-17", "en")).toContain("tomorrow, Sat 17 October");
  });

  it("reminds Arabic-speaking guests in Arabic, not English", () => {
    for (const locale of ["ar", "ar-SA", "AR"]) {
      const t = eveGuestText("2026-10-17", locale);
      expect(t).toContain("تذكير");
      expect(t).toContain("17");
      expect(t).not.toContain("tomorrow");
    }
    expect(eveGuestText("2026-10-17", "ru-RU")).toContain("на завтра");
    expect(eveGuestText("2026-10-17", null)).toContain("на завтра");
  });
});
