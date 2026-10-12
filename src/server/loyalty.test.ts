import { describe, expect, it } from "vitest";
import { levelFor, perksFor, perksKey } from "@/lib/loyalty-levels";
import { newRefCode, REF_RE, refLink, referralText } from "./loyalty";

describe("guest statuses", () => {
  it("climbs the ladder by score and names the next step", () => {
    expect(levelFor(0)).toMatchObject({ cur: { id: "guest" }, next: { id: "silver", min: 1 } });
    expect(levelFor(2)).toMatchObject({ cur: { id: "silver" }, next: { id: "gold" } });
    expect(levelFor(3).cur.id).toBe("gold");
    expect(levelFor(40)).toMatchObject({ cur: { id: "black" }, next: null });
  });

  it("uses the owner's perks in Russian only and translated defaults elsewhere", () => {
    const settings = { [perksKey("gold")]: "  Бутылка шампанского  " };
    expect(perksFor("gold", "ru", settings)).toBe("Бутылка шампанского");
    expect(perksFor("gold", "en", settings)).toMatch(/Priority/);
    expect(perksFor("gold", "ar", settings)).not.toMatch(/[a-zа-я]/i);
    expect(perksFor("silver", "ru", { [perksKey("silver")]: "   " })).toMatch(/Приоритет/);
  });

  it("makes link codes that fit the start link and the 64-char start parameter", () => {
    const codes = new Set(Array.from({ length: 200 }, newRefCode));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(REF_RE.test(`ref_${c}`)).toBe(true);
    expect(REF_RE.test("ref_ABCDEFGH")).toBe(false);
    expect(REF_RE.test("ref_abc")).toBe(false);
    expect(refLink("rasputin_bot", "abcdefgh")).toBe(
      "https://t.me/rasputin_bot?start=ref_abcdefgh",
    );
  });

  it("speaks Russian by default, Arabic to Arabic guests, English otherwise", () => {
    expect(referralText("thanks")).toMatch(/Спасибо/);
    expect(referralText("thanks", "ar")).toMatch(/شكرًا/);
    expect(referralText("thanks", "en")).toMatch(/Thank you/);
  });
});
