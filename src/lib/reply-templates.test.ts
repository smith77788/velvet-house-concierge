import { describe, expect, it } from "vitest";
import { DEFAULT_REPLY_TEMPLATES, fillTemplate } from "./reply-templates";

describe("reply templates", () => {
  it("fills the client's details", () => {
    expect(
      fillTemplate("Здравствуйте[, {имя}]! Ваша заявка по анкете «{анкета}» ({город}).", {
        name: "Илья",
        profile: "Аня",
        city: "Москва",
      }),
    ).toBe("Здравствуйте, Илья! Ваша заявка по анкете «Аня» (Москва).");
  });

  it("drops a bracketed part whose details are unknown, without stray punctuation", () => {
    expect(fillTemplate("Здравствуйте[, {имя}]!", {})).toBe("Здравствуйте!");
    expect(fillTemplate(DEFAULT_REPLY_TEMPLATES[4], { profile: "Аня" })).toBe(
      "Всё подтверждено: Аня. Если что-то изменится — просто напишите сюда.",
    );
    expect(fillTemplate(DEFAULT_REPLY_TEMPLATES[2], {})).toBe(
      "Точную стоимость назову под ваш формат: дату, время и продолжительность.",
    );
  });

  it("leaves text that only looks like a placeholder", () => {
    expect(fillTemplate("Код {abc} и [скобки]", {})).toBe("Код {abc} и скобки");
  });

  it("keeps every default template meaningful with no details at all", () => {
    for (const t of DEFAULT_REPLY_TEMPLATES) {
      const out = fillTemplate(t, {});
      expect(out).not.toMatch(/[{}[\]]|«»|\s[,.!?]/);
      expect(out.length).toBeGreaterThan(20);
    }
  });
});
