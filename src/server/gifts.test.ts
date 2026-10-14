import { describe, expect, it } from "vitest";
import {
  GIFT_START_RE,
  encodeGiftPayload,
  giftBlocker,
  giftShareUrl,
  newGiftCode,
  parseGiftPayload,
  passScope,
  passesPerMonth,
  type GiftRow,
} from "./gifts";
import { getPlan } from "./club";

describe("gifts", () => {
  it("makes codes that fit the deep link", () => {
    for (let i = 0; i < 50; i++) expect(`g_${newGiftCode()}`).toMatch(GIFT_START_RE);
  });

  it("round-trips the invoice payload and rejects garbage", () => {
    const plan = getPlan("year")!;
    expect(parseGiftPayload(encodeGiftPayload(plan, 42, 12000))).toEqual({
      plan,
      userId: 42,
      stars: 12000,
    });
    expect(parseGiftPayload("club:month:all:42:1500")).toBeNull();
    expect(parseGiftPayload("gift:week:42:10")).toBeNull();
    expect(parseGiftPayload("gift:month:0:10")).toBeNull();
  });

  it("shares with a text that doesn't name the agency", () => {
    const url = decodeURIComponent(giftShareUrl("https://t.me/b?start=g_abcdefghjk", "gift"));
    expect(url).toContain("start=g_abcdefghjk");
    expect(url).not.toMatch(/trump|escort|эскорт|модел/i);
  });

  it("lets the owner change the monthly passes within sane bounds", () => {
    expect(passesPerMonth({})).toBe(3);
    expect(passesPerMonth({ gift_passes_per_month: "0" })).toBe(0);
    expect(passesPerMonth({ gift_passes_per_month: "5" })).toBe(5);
    expect(passesPerMonth({ gift_passes_per_month: "-1" })).toBe(3);
    expect(passesPerMonth({ gift_passes_per_month: "lots" })).toBe(3);
  });

  it("passes open every city when the giver has it, else the giver's longest city", () => {
    expect(passScope([])).toBeNull();
    const soon = new Date(Date.now() + 1e6).toISOString();
    const later = new Date(Date.now() + 1e9).toISOString();
    expect(
      passScope([
        { scope: "moscow", expiresAt: later },
        { scope: "all", expiresAt: soon },
      ]),
    ).toBe("all");
    expect(
      passScope([
        { scope: "moscow", expiresAt: soon },
        { scope: "dubai", expiresAt: later },
      ]),
    ).toBe("dubai");
  });

  it("explains why a gift can't be opened", () => {
    const g = {
      giver_id: 1,
      status: "open",
      link_expires_at: new Date(Date.now() + DAY),
    } as unknown as GiftRow;
    expect(giftBlocker(null, 2)).toBe("unknown");
    expect(giftBlocker(g, 1)).toBe("own");
    expect(giftBlocker(g, 2)).toBeNull();
    expect(giftBlocker({ ...g, status: "redeemed" }, 2)).toBe("used");
    expect(giftBlocker({ ...g, status: "refunded" }, 2)).toBe("refunded");
    expect(giftBlocker({ ...g, link_expires_at: new Date(Date.now() - 1) }, 2)).toBe("expired");
  });
});

const DAY = 86_400_000;
