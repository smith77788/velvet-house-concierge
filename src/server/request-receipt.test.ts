import { describe, expect, it } from "vitest";
import { answerTimingLine, receiptAbout, requestReceipt } from "./request-receipt";

const APP = "https://app.example.com";

describe("request receipt", () => {
  it("says which request it is about", () => {
    expect(receiptAbout({ profileName: "Анна", city: "moscow", date: "2026-11-24" }, "ru")).toMatch(
      /^Анна · .+ · 24 ноября$/,
    );
    expect(receiptAbout({ profileName: "Анна", city: "не указан" }, "ru")).toBe("Анна");
  });

  it("price request: free, answer here, timing, a question welcome, two buttons", () => {
    const r = requestReceipt(
      "price_requested",
      { profileName: "Анна", method: "telegram", locale: "ru" },
      { offHours: false, slaMinutes: 15 },
      APP,
      "\nОриентир: от 30 000 ₽",
    );
    expect(r.text).toContain("бесплатно");
    expect(r.text).toContain("Ориентир: от 30 000 ₽");
    expect(r.text).toContain("Ваш запрос: Анна");
    expect(r.text).toContain("сюда, в этот чат");
    expect(r.text).toContain("в течение 15 минут");
    expect(r.text).toContain("просто напишите его сюда");
    expect(r.text).not.toContain("лично");
    expect(r.replyMarkup?.inline_keyboard.map((row) => row[0].text)).toEqual([
      "✦ Мои заявки",
      "Смотреть другие анкеты",
    ]);
  });

  it("off hours: says when the answer comes instead of a promise of minutes", () => {
    const r = requestReceipt(
      "received",
      { method: "telegram", locale: "ru" },
      { offHours: true, opensAt: "10", slaMinutes: 15, moscow: true },
      APP,
    );
    expect(r.text).toContain("ответим с 10:00 по Москве");
    expect(r.text).not.toContain("минут");
    expect(r.replyMarkup?.inline_keyboard).toHaveLength(1);
  });

  it("another channel chosen: the manager contacts them there", () => {
    const r = requestReceipt(
      "received",
      { method: "whatsapp", locale: "en" },
      { offHours: false },
      "",
    );
    expect(r.text).toContain("via the method you chose");
    expect(r.replyMarkup).toBeUndefined();
  });

  it("escapes the profile name", () => {
    const r = requestReceipt("received", { profileName: "<b>x</b>" }, { offHours: false });
    expect(r.text).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("answer timing line", () => {
  it("promises nothing when the target is unknown or unrealistic", () => {
    expect(answerTimingLine("ru", { offHours: false })).toBeNull();
    expect(answerTimingLine("ru", { offHours: false, slaMinutes: 0 })).toBeNull();
    expect(answerTimingLine("ru", { offHours: false, slaMinutes: 240 })).toBeNull();
  });

  it("says the usual answer time, and the opening hour at night", () => {
    expect(answerTimingLine("ru", { offHours: false, slaMinutes: 15 })).toContain("15 минут");
    expect(
      answerTimingLine("en", { offHours: true, opensAt: "10", slaMinutes: 15, moscow: true }),
    ).toContain("10:00");
  });
});
