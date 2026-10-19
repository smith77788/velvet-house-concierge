import { describe, expect, it } from "vitest";
import { CHAT_PROBLEM, chatProblemText, systemNoteText } from "./chat-text";

describe("chat problems in the reader's language", () => {
  it("has every text in every language", () => {
    const keys = Object.keys(CHAT_PROBLEM.ru).sort();
    expect(Object.keys(CHAT_PROBLEM.en).sort()).toEqual(keys);
    expect(Object.keys(CHAT_PROBLEM.ar).sort()).toEqual(keys);
  });
  it("fills in the count", () => {
    expect(chatProblemText("unanswered", "en", 5)).toBe(
      "You have sent 5 messages in a row. Wait for a reply, then write more.",
    );
    expect(chatProblemText("unanswered", "ru", 5)).toContain("5 сообщений");
  });
});

describe("system notes", () => {
  it("translates the notes a guest can meet, and contact labels", () => {
    const shared = "Модель поделилась контактами:\nTelegram: @anna\nТелефон: +79991234567";
    expect(systemNoteText(shared, "en")).toBe(
      "The model shared her contacts:\nTelegram: @anna\nPhone: +79991234567",
    );
    expect(systemNoteText("Модель заблокировала клиента", "ar")).toBe("حظرت العارضة العميل");
  });
  it("keeps Russian and unknown notes as written", () => {
    expect(systemNoteText("Модель заблокировала клиента", "ru")).toBe(
      "Модель заблокировала клиента",
    );
    expect(systemNoteText("Что-то новое", "en")).toBe("Что-то новое");
  });
});
