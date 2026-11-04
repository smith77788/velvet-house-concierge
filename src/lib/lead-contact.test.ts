import { describe, expect, it } from "vitest";
import {
  firstReply,
  isUrgent,
  leadContactLinks,
  waitingFor,
  withWhatsAppText,
} from "./lead-contact";
import { lossBreakdown } from "./lead-contact";

describe("lead contact links", () => {
  it("opens Telegram by @username", () => {
    expect(leadContactLinks({ method: "telegram", contact: "@john_doe" })).toEqual([
      { kind: "telegram", label: "Telegram", href: "https://t.me/john_doe" },
    ]);
  });

  it("prefers the method the client chose for a phone number", () => {
    const links = leadContactLinks({ method: "whatsapp", contact: "+7 (999) 123-45-67" });
    expect(links.map((l) => l.href)).toEqual(["https://wa.me/79991234567", "tel:+79991234567"]);
  });

  it("adds the signed-in Telegram account first and never repeats a link", () => {
    const links = leadContactLinks({
      method: "telegram",
      contact: "@anna_k",
      tg_username: "anna_k",
    });
    expect(links).toHaveLength(1);
  });

  it("handles e-mail and junk", () => {
    expect(leadContactLinks({ method: "email", contact: "a@b.co" })[0].href).toBe("mailto:a@b.co");
    expect(leadContactLinks({ method: "phone", contact: "позвоните вечером" })).toEqual([]);
  });

  it("tells how long the client has been waiting", () => {
    const now = Date.parse("2026-10-13T12:00:00Z");
    expect(waitingFor("2026-10-13T11:55:00Z", now)).toBe("5 мин");
    expect(waitingFor("2026-10-13T09:50:00Z", now)).toBe("2 ч 10 мин");
    expect(waitingFor("2026-10-10T12:00:00Z", now)).toBe("3 дн");
    expect(isUrgent("2026-10-13T11:50:00Z", now)).toBe(false);
    expect(isUrgent("2026-10-13T11:40:00Z", now)).toBe(true);
  });
});

describe("first reply", () => {
  it("greets by name, names the request and promises discretion", () => {
    const ru = firstReply(
      { name: "Алексей", profile_name: "Анна", city: "moscow", date: "Сегодня", locale: "ru" },
      "TRUMP CURVES",
      "Москва",
    );
    expect(ru).toBe(
      "Здравствуйте, Алексей! Это TRUMP CURVES. Получили вашу заявку по анкете «Анна» (Москва, Сегодня). Уточню детали и вернусь к вам в ближайшее время. Всё строго конфиденциально.",
    );
    expect(firstReply({ locale: "en" }, "TC")).toMatch(
      /^Hello! This is TC\. We have received your request\./,
    );
  });

  it("answers a price question with the guide and asks only for what is missing", () => {
    const price = firstReply(
      {
        name: "Илья",
        profile_name: "Аня",
        notes: "Запрос стоимости по анкете (кнопка «Узнать стоимость»).",
      },
      "TC",
      "Санкт-Петербург",
      { price: "от 30 000 ₽ за час" },
    );
    expect(price).toContain("Ориентир по анкете «Аня» — от 30 000 ₽ за час.");
    expect(price).toContain("подскажите дату, время и сколько часов планируете");
    expect(firstReply({ profile_name: "Аня" }, "TC")).toContain(
      "Подскажите, пожалуйста, удобную дату и время — сразу проверю, свободна ли «Аня».",
    );
    expect(
      firstReply({ profile_name: "Аня", date: "завтра" }, "TC", null, { profileUnavailable: true }),
    ).toContain("«Аня» на эту дату недоступна, но могу предложить похожих моделей");
  });

  it("pre-fills WhatsApp only", () => {
    expect(withWhatsAppText("https://wa.me/79991234567", "Привет")).toBe(
      "https://wa.me/79991234567?text=%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82",
    );
    expect(withWhatsAppText("tel:+7999", "x")).toBe("tel:+7999");
  });
});

describe("lossBreakdown", () => {
  const now = Date.parse("2026-10-20T12:00:00Z");
  const lost = (reason: string | null, daysAgo = 1) => ({
    status: "closed",
    outcome: "lost",
    loss_reason: reason,
    created_at: new Date(now - daysAgo * 86_400_000).toISOString(),
  });
  it("counts recent fell-through requests by reason, most frequent first", () => {
    const b = lossBreakdown(
      [
        lost("slow"),
        lost("busy"),
        lost("slow"),
        lost(null),
        lost("price", 40),
        { ...lost("busy"), outcome: "done" },
      ],
      30,
      now,
    );
    expect(b.total).toBe(4);
    expect(b.unmarked).toBe(1);
    expect(b.reasons.map((r) => [r.value, r.n])).toEqual([
      ["slow", 2],
      ["busy", 1],
    ]);
  });
});
