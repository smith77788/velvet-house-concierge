import { describe, expect, it } from "vitest";
import { cleanReviewText, inviteKeyboard, moderationCard, moderationKeyboard } from "./reviews";

describe("cleanReviewText", () => {
  it("removes links, handles, phones and e-mails", () => {
    const out = cleanReviewText(
      "Всё прекрасно! пишите @someone или +7 (999) 123-45-67, a@b.co, https://x.y/z t.me/abc",
    );
    expect(out).not.toMatch(/@someone|999|a@b|https|t\.me/);
    expect(out.startsWith("Всё прекрасно!")).toBe(true);
  });

  it("caps the length", () => {
    expect(cleanReviewText("а".repeat(2000)).length).toBe(800);
  });
});

describe("keyboards", () => {
  const id = "00000000-0000-4000-8000-000000000000";
  it("fit Telegram's 64-byte callback limit", () => {
    const all = [
      ...inviteKeyboard(id).inline_keyboard.flat(),
      ...moderationKeyboard(id).inline_keyboard.flat(),
    ];
    for (const b of all) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
    expect(inviteKeyboard(id).inline_keyboard[0]).toHaveLength(5);
  });

  it("offer the opposite action once a review is moderated", () => {
    expect(moderationKeyboard(id, "approved").inline_keyboard[0].map((b) => b.text)).toEqual([
      "🙈 Снять с сайта",
    ]);
  });
});

describe("moderationCard", () => {
  it("escapes the guest's text and asks to check it for identifying details", () => {
    const card = moderationCard({ rating: 4, text: "a < b", profile_name: null });
    expect(card).toContain("a &lt; b");
    expect(card).toContain("анонимно");
    expect(card).toContain("узнаваемых деталей");
    expect(card).toContain("★★★★☆");
  });
});
