import { describe, expect, it } from "vitest";
import {
  agencyHour,
  blockedNoticeText,
  eveAdminText,
  eveGuestKeyboard,
  eveGuestText,
  guestHoursNow,
  nudgeText,
  outcomeText,
  soonText,
} from "./reminders";

const lead = {
  name: "Иван <b>",
  tg_username: "ivan_guest",
  profile_name: "Алиса",
  city: "Москва",
  date: "2026-10-17",
};

describe("reminders", () => {
  it("tells managers once that the guest blocked the bot", () => {
    const t = blockedNoticeText(lead);
    expect(t).toContain("Гость заблокировал бота");
    expect(t).toContain("Иван &lt;b&gt;");
    expect(t).toContain("напоминания и эскалации по этой заявке остановлены");
  });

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

  it("raises the alarm for an untaken request for today or tomorrow", () => {
    expect(soonText(lead, "2026-10-17")).toContain("Заявка на сегодня всё ещё не взята");
    const t = soonText(lead, "2026-10-16");
    expect(t).toContain("Заявка на завтра всё ещё не взята");
    expect(t).toContain("сб, 17 октября");
    expect(t).toContain("Иван &lt;b&gt;");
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

  it("asks managers how a request ended, naming yesterday's date", () => {
    const t = outcomeText(lead, "2026-10-18");
    expect(t).toContain("Чем закончилась заявка?");
    expect(t).toContain("сб, 17 октября (вчера)");
    expect(t).toContain("Иван &lt;b&gt; (@ivan_guest)");
    expect(outcomeText(lead, "2026-10-25")).not.toContain("(вчера)");
    expect(outcomeText({ ...lead, date: "на выходных <i>" }, "2026-10-25")).toContain(
      "Дата: на выходных &lt;i&gt;",
    );
    expect(outcomeText({ ...lead, date: null }, "2026-10-25")).not.toContain("Дата:");
  });

  it("lets the guest move or cancel from the eve reminder", () => {
    expect(eveGuestText("2026-10-17", "ru")).toContain("перенесите или отмените");
    expect(eveGuestKeyboard("https://app.example", "en")).toEqual({
      inline_keyboard: [
        [{ text: "Change date or cancel", web_app: { url: "https://app.example/me" } }],
      ],
    });
    expect(eveGuestKeyboard("", "ru")).toBeUndefined();
  });

  it("marks the second outcome question as the last one", () => {
    expect(outcomeText(lead, "2026-10-20", true)).toContain("последнее напоминание");
  });
});
