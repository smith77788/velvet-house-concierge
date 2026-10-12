import { describe, expect, it } from "vitest";
import {
  CLUB_DESCRIPTION,
  CLUB_PLANS,
  canView,
  clubInvoicePayload,
  encodePayload,
  extendExpiry,
  getPlan,
  invoiceTitle,
  manualClubAmount,
  coinAmount,
  manualClubDetails,
  parsePayload,
  planPrice,
} from "./club";

const month = getPlan("month")!;

describe("club payload", () => {
  it("round-trips plan, scope, user and price", () => {
    expect(parsePayload(encodePayload(month, "all", 123456789, 1500))).toEqual({
      plan: month,
      scope: "all",
      userId: 123456789,
      stars: 1500,
    });
    expect(parsePayload(encodePayload(month, "saint-petersburg", 7, 900))?.scope).toBe(
      "saint-petersburg",
    );
  });

  it("reads the older payload without a scope as all cities", () => {
    expect(parsePayload("club:month:42:1500")?.scope).toBe("all");
  });

  it("rejects unknown plans, unknown cities and malformed payloads", () => {
    expect(parsePayload("club:forever:all:1:100")).toBeNull();
    expect(parsePayload("club:month:atlantis:1:100")).toBeNull();
    expect(parsePayload("club:month:all:abc:100")).toBeNull();
    expect(parsePayload("club:month:all:1:0")).toBeNull();
    expect(parsePayload("inquiry")).toBeNull();
    expect(parsePayload(undefined)).toBeNull();
  });
});

describe("club invoice links", () => {
  it("uses the TRUMP CURVES brand in the paid-section invoice description", () => {
    expect(CLUB_DESCRIPTION).toContain("TRUMP CURVES");
    expect(CLUB_DESCRIPTION).not.toContain("RASPUTIN");
  });

  it("keeps Stars invoice titles within Telegram's 32-character limit", () => {
    for (const plan of CLUB_PLANS) {
      for (const scope of ["all", "moscow", "saint-petersburg", "dubai"] as const) {
        expect(invoiceTitle(plan, scope).length).toBeLessThanOrEqual(32);
      }
    }
  });

  it("omits provider_token for Telegram Stars invoices", () => {
    const payload = clubInvoicePayload(month, "all", 123, 1500);
    expect(payload).toMatchObject({
      title: expect.any(String),
      currency: "XTR",
      prices: [{ label: expect.any(String), amount: 1500 }],
    });
    expect(payload).not.toHaveProperty("provider_token");
  });
});

describe("planPrice", () => {
  it("prices all cities and one city separately, with overrides", () => {
    const all = planPrice(month);
    const city = planPrice(month, {}, "moscow");
    expect(city).toBeLessThan(all);
    expect(planPrice(month, { club_price_month: "990" })).toBe(990);
    expect(planPrice(month, { club_price_month: "990" }, "moscow")).toBe(city);
    expect(planPrice(month, { club_price_city_month: "500" }, "moscow")).toBe(500);
    expect(planPrice(month, { club_price_month: "abc" })).toBe(all);
    expect(planPrice(month, { club_price_month: "-5" })).toBe(all);
    expect(planPrice(month, { club_price_month: "1.5" })).toBe(all);
  });

  it("has a positive default for every plan and scope", () => {
    for (const p of CLUB_PLANS) {
      expect(planPrice(p)).toBeGreaterThan(0);
      expect(planPrice(p, {}, "dubai")).toBeGreaterThan(0);
    }
  });
});

describe("manual payment settings", () => {
  it("reads separate RUB and crypto prices for all cities and one city", () => {
    const settings = {
      club_price_rub_all_month: "12 000 ₽",
      club_price_crypto_city_month: "120 USDT",
      club_payment_rub_details: "СБП: +7 900 000-00-00",
    };
    expect(manualClubAmount("rub", month, "all", settings)).toBe("12 000 ₽");
    expect(manualClubAmount("crypto", month, "moscow", settings)).toBe("120 USDT");
    expect(manualClubAmount("rub", month, "moscow", settings)).toBeNull();
    expect(manualClubDetails("rub", settings)).toBe("СБП: +7 900 000-00-00");
    expect(manualClubDetails("crypto", settings)).toBeNull();
  });

  it("bills USDT/USDC in dollars and BTC/ETH by the rate, rounding up", () => {
    const settings = { club_price_usd_city_month: "120 $" };
    expect(manualClubAmount("usdt", month, "moscow", settings)).toBe("120 USDT");
    expect(manualClubAmount("usdc", month, "moscow", settings)).toBe("120 USDC");
    expect(manualClubAmount("btc", month, "moscow", settings, { btc: 64_000 })).toBe(
      "0.001875 BTC (≈ 120 $)",
    );
    expect(manualClubAmount("eth", month, "moscow", settings, { eth: 3_333 })).toBe(
      "0.03601 ETH (≈ 120 $)",
    );
    // no rate, no price: the method is not offered
    expect(manualClubAmount("btc", month, "moscow", settings)).toBeNull();
    expect(manualClubAmount("usdt", month, "all", settings)).toBeNull();
    expect(coinAmount(100, 3, 5)).toBe("33.33334");
  });

  it("rejects malformed amounts and oversized requisites", () => {
    expect(manualClubAmount("rub", month, "all", { club_price_rub_all_month: "free" })).toBeNull();
    expect(manualClubDetails("rub", { club_payment_rub_details: "x".repeat(4001) })).toBeNull();
  });
});

describe("canView", () => {
  const until = "2099-01-01T00:00:00.000Z";
  it("opens one city or every city", () => {
    expect(canView([{ scope: "moscow", expiresAt: until }], "moscow")).toBe(true);
    expect(canView([{ scope: "moscow", expiresAt: until }], "dubai")).toBe(false);
    expect(canView([{ scope: "all", expiresAt: until }], "dubai")).toBe(true);
    expect(canView([], "moscow")).toBe(false);
  });

  it("opens a multi-city profile when any assigned city is granted", () => {
    expect(canView([{ scope: "abu-dhabi", expiresAt: until }], ["dubai", "abu-dhabi"])).toBe(true);
    expect(canView([{ scope: "moscow", expiresAt: until }], ["dubai", "abu-dhabi"])).toBe(false);
  });

  it("does not open a profile after a city grant expires", () => {
    expect(canView([{ scope: "moscow", expiresAt: "2020-01-01T00:00:00.000Z" }], "moscow")).toBe(
      false,
    );
  });
});

describe("extendExpiry", () => {
  const now = new Date("2026-10-11T12:00:00Z");
  const day = 86_400_000;

  it("starts from now for a new or expired member", () => {
    expect(extendExpiry(null, 30, now).getTime()).toBe(now.getTime() + 30 * day);
    const expired = new Date(now.getTime() - 5 * day);
    expect(extendExpiry(expired, 30, now).getTime()).toBe(now.getTime() + 30 * day);
  });

  it("adds on top of remaining time for an active member", () => {
    const active = new Date(now.getTime() + 10 * day);
    expect(extendExpiry(active, 30, now).getTime()).toBe(active.getTime() + 30 * day);
  });
});

describe("signed closed-catalogue photo URLs", () => {
  it("accepts its own signature and rejects tampering or expiry", async () => {
    const { vi } = await import("vitest");
    vi.stubEnv("BOT_TOKEN", "123:test");
    const { signedUploadUrl, verifyUploadToken } = await import("./club");
    const now = Date.UTC(2026, 9, 11, 12, 30);
    const url = signedUploadUrl("a.webp", now);
    const token = new URL(url, "http://x").searchParams.get("t");
    expect(verifyUploadToken("a.webp", token, now)).toBe(true);
    expect(verifyUploadToken("b.webp", token, now)).toBe(false);
    expect(verifyUploadToken("a.webp", null, now)).toBe(false);
    const expiry = Number(token!.split(".")[0]) * 1000;
    expect(verifyUploadToken("a.webp", token, expiry - 1)).toBe(true);
    expect(verifyUploadToken("a.webp", token, expiry)).toBe(false);
    expect(verifyUploadToken("a.webp", token, now + 3 * 3_600_000)).toBe(false);
    vi.unstubAllEnvs();
  });
});
