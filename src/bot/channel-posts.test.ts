import { describe, expect, it } from "vitest";
import { CHANNEL_POSTS } from "./channel-posts";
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
});
