import { describe, expect, it } from "vitest";
import { plainText, readableDetail } from "./plain-text";

describe("messages shown to guests", () => {
  it("drops Telegram HTML tags and decodes entities", () => {
    expect(plainText("✦ Запрос закрыт.\n\n<i>Запрос: Пхукет</i>")).toBe(
      "✦ Запрос закрыт.\n\nЗапрос: Пхукет",
    );
    expect(plainText("a<br>b &amp; c &lt;3")).toBe("a\nb & c <3");
    expect(plainText(null)).toBe("");
  });

  it("shows event dates in the guest's format", () => {
    expect(readableDetail("2026-10-31 · Поездка", "ru")).toBe("31 октября · Поездка");
    expect(readableDetail("2026-10-31", "en")).toBe("31 October");
  });
});
