import { describe, expect, it } from "vitest";
import { warmSignalKeyboard, warmSignalText } from "./warm-signals";

const w = {
  clientId: "123e4567-e89b-12d3-a456-426614174000",
  tgUserId: 5150472908,
  name: "<Женя>",
  username: "evg",
  managerId: null,
  viewed: ["Ева", "Мия", "A", "B", "C", "D"],
  appOpens: 2,
  hoursSinceStart: 3.5,
};

describe("warm signal", () => {
  it("says what the guest looked at, escaped", () => {
    const text = warmSignalText(w);
    expect(text).toContain("&lt;Женя&gt; @evg");
    expect(text).toContain("Смотрел анкеты: Ева, Мия, A, B, C и ещё 1");
    expect(text).toContain("Открывал приложение за сутки: 2");
    expect(text).toContain("В боте: 3 ч");
  });

  it("keeps every button's data within Telegram's 64 bytes", () => {
    const kb = warmSignalKeyboard(w, "https://app.test");
    for (const b of kb.inline_keyboard.flat())
      if ("callback_data" in b) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
    expect(kb.inline_keyboard.flat().map((b) => b.text)).toContain("🤝 Предложить помощь");
  });
});
