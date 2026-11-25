import { describe, expect, it } from "vitest";
import { CHANNEL_POSTS } from "./channel-posts";
import { fillPostPrices, postPricesFrom } from "@/lib/channel-post-copy";
import { PROMO_CARD_KEYS } from "@/server/promo-card";
import { MAX_CHANNEL_CAPTION_LENGTH } from "@/server/channel";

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
