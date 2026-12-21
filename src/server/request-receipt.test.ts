import { describe, expect, it, vi } from "vitest";
import { CRM_SETTING_KEYS, crmSettings, loadCrmSettings } from "./crm-plus";
import {
  answerTimingLine,
  buildRequestReceipt,
  receiptAbout,
  requestReceipt,
} from "./request-receipt";

vi.mock("./crm-plus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./crm-plus")>()),
  loadCrmSettings: vi.fn(),
}));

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

it("does not quote an invalid opening minute", () => {
  expect(answerTimingLine("ru", { offHours: true, opensAt: "08:77" })).toContain(
    "в начале рабочего дня",
  );
});

describe("the Telegram receipt uses configured working hours", () => {
  it.each([
    ["ru", "10:30 – 22:00", "10:30"],
    ["ru", "10:30 — 22:00", "10:30"],
    ["en", "18:45-04:00", "18:45"],
    ["ar", "9:15-22", "09:15"],
  ])("preserves opening minutes for %s, %s", async (locale, hours, opensAt) => {
    const clock = vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T05:00:00Z"));
    const settings = vi.mocked(loadCrmSettings);
    settings.mockResolvedValue(crmSettings({ [CRM_SETTING_KEYS.hours]: hours }));
    try {
      const receipt = await buildRequestReceipt("received", { locale, method: "telegram" });
      expect(receipt.text).toContain(opensAt);
      expect(receipt.text).not.toContain(opensAt.replace(/:\d{2}$/, ":00"));
      vi.setSystemTime(new Date(`2026-12-20T${opensAt}:00+03:00`));
      const atOpening = await buildRequestReceipt("received", { locale, method: "telegram" });
      expect(atOpening.text).toContain("15");
      expect(atOpening.text).not.toContain(opensAt);
    } finally {
      settings.mockReset();
      clock.useRealTimers();
    }
  });
});
