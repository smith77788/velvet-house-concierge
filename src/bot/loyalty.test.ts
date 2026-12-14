import { describe, expect, it } from "vitest";
import { bonusText, privilegesKeyboard } from "./loyalty";

const state = {
  level: "silver" as const,
  levelName: "Silver",
  score: 2,
  visits: 1,
  referrals: 1,
  next: { level: "gold" as const, name: "Gold", need: 1 },
  perks: "Приоритет <и> шампанское",
  refCode: "abcdefgh",
};

describe("/bonus", () => {
  it("shows status, progress, escaped perks and the personal link", () => {
    const text = bonusText(state, "trumpcurves_bot", "ru");
    expect(text).toContain("Ваш статус: Silver");
    expect(text).toContain("Guest → <b>Silver</b> → Gold → Black");
    expect(text).toContain("До Gold: ещё 1");
    expect(text).toContain("Приоритет &lt;и&gt; шампанское");
    expect(text).toContain("https://t.me/trumpcurves_bot?start=ref_abcdefgh");
    expect(bonusText({ ...state, next: null }, "b", "en")).toContain("our highest status");
  });

  it("offers sharing and, with a Mini App, the privileges page", () => {
    const share = "https://t.me/share/url?url=x";
    const only = privilegesKeyboard(share, "ru").inline_keyboard;
    expect(only).toEqual([[{ text: "↗ Поделиться ссылкой", url: share }]]);
    const full = privilegesKeyboard(share, "en", "https://app.example").inline_keyboard;
    expect(full[1][0]).toMatchObject({ web_app: { url: "https://app.example/privileges" } });
  });
});
