import { describe, expect, it } from "vitest";
import { CHANNEL_POSTS } from "./channel-posts";
import { fillPostPrices, postPricesFrom } from "@/lib/channel-post-copy";
import { PROMO_CARD_KEYS } from "@/server/promo-card";
import { MAX_CHANNEL_CAPTION_LENGTH } from "@/server/channel";
import { CRUDE, FORBIDDEN } from "@/server/ai-staff/content";

describe("channel promo posts", () => {
  it("every post maps to a real poster and a channel-safe caption", () => {
    expect(CHANNEL_POSTS.length).toBeGreaterThanOrEqual(5);
    for (const p of CHANNEL_POSTS) {
      expect(PROMO_CARD_KEYS, p.key).toContain(p.key);
      expect(p.caption.length, p.key).toBeLessThanOrEqual(MAX_CHANNEL_CAPTION_LENGTH);
      expect(p.label.trim().length, p.key).toBeGreaterThan(0);
      // Each post offers at least one call-to-action button.
      expect(p.buttons.flat().length, p.key).toBeGreaterThan(0);
      for (const b of p.buttons.flat()) {
        expect(b.text.trim().length, p.key).toBeGreaterThan(0);
        expect("app" in b || "start" in b, p.key).toBe(true);
      }
    }
  });

  it("stays within the brand's hard limits: 18+, no explicit or crude words, our brand only", () => {
    for (const p of CHANNEL_POSTS) {
      const text = fillPostPrices(p.caption).replace(/<[^>]+>/g, "");
      expect(text, p.key).toContain("18+");
      expect(text, p.key).toContain("Trump Curves");
      expect(FORBIDDEN.test(text), p.key).toBe(false);
      expect(CRUDE.test(text), p.key).toBe(false);
      expect(/rasputin|распутин|velvet|golden dolls/i.test(text), p.key).toBe(false);
      // The only money in a post is the price of catalogue access.
      expect(/\d\s*(₽|руб|\$|usd)/i.test(p.caption), p.key).toBe(false);
    }
  });

  it("catches crude and masked words but not ordinary ones", () => {
    for (const bad of ["вечер х*йня", "приехал крокодил", "без е*ли мозгов", "бля"])
      expect(CRUDE.test(bad), bad).toBe(true);
    for (const ok of ["свежего хлеба", "худой ужин", "небольшой", "учебная", "Trump Curves"])
      expect(CRUDE.test(ok), ok).toBe(false);
  });

  it("keeps post keys unique", () => {
    const keys = CHANNEL_POSTS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("fills the showcase prices from settings, «по заявке» when unset", () => {
    const showcase = CHANNEL_POSTS.find((p) => p.key === "premium")!;
    const prices = postPricesFrom({
      club_price_rub_all_forever: "650 000 ₽",
      club_price_rub_city_forever: "200 000 ₽",
    });
    const filled = fillPostPrices(showcase.caption, prices);
    expect(filled).toContain("Доступ навсегда: 650 000 ₽");
    expect(filled).toContain("Доступ навсегда: 200 000 ₽");
    expect(filled).not.toContain("{price_");
    expect(filled.length).toBeLessThanOrEqual(MAX_CHANNEL_CAPTION_LENGTH);
    expect(fillPostPrices(showcase.caption)).toContain("Доступ навсегда: по заявке");
    expect(fillPostPrices("{price_all}", { all: "<b>" })).toBe("&lt;b&gt;");
  });
});
