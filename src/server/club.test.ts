import { describe, expect, it } from "vitest";
import {
  ALL_CLUB_PLANS,
  CLUB_DESCRIPTION,
  CLUB_PLANS,
  FOREVER_DAYS,
  FOREVER_PLAN,
  isForever,
  offeredPlan,
  ownerForeverPriceSettings,
  untilText,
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
  splitStars,
  encodePartPayload,
  parsePartPayload,
  partAmount,
  clubPartInvoicePayload,
  starsPayable,
  nextPart,
} from "./club";
import { fmtParts, splitStarsBy } from "@/lib/club-price-sync";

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
    expect(parsePayload("club:week:all:1:100")).toBeNull();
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
    for (const plan of ALL_CLUB_PLANS) {
      for (const scope of ["all", "moscow", "saint-petersburg", "dubai"] as const) {
        for (const lang of ["ru", "en", "ar"] as const) {
          expect(invoiceTitle(plan, scope, lang).length).toBeLessThanOrEqual(32);
        }
      }
    }
    expect(invoiceTitle(FOREVER_PLAN, "saint-petersburg")).toContain("навсегда");
    // Never cut mid-word in other languages either.
    expect(invoiceTitle(FOREVER_PLAN, "saint-petersburg", "en")).toBe("Saint Petersburg · forever");
    expect(invoiceTitle(FOREVER_PLAN, "dubai", "en")).toBe("Access · Dubai · forever");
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

  it("opens access forever, and a later grant never shortens it", () => {
    const active = new Date(now.getTime() + 10 * day);
    const forever = extendExpiry(active, FOREVER_DAYS, now);
    expect(isForever(forever)).toBe(true);
    expect(extendExpiry(null, FOREVER_DAYS, now).getTime()).toBe(forever.getTime());
    expect(extendExpiry(forever, 30, now).getTime()).toBe(forever.getTime());
    expect(isForever(active)).toBe(false);
  });
});

describe("access forever", () => {
  it("is the only plan sold, with both coverages", () => {
    expect(CLUB_PLANS.map((p) => p.id)).toEqual(["forever"]);
    expect(planPrice(FOREVER_PLAN)).toBeGreaterThan(planPrice(FOREVER_PLAN, {}, "moscow"));
    expect(planPrice(FOREVER_PLAN, { club_price_forever: "2000000" })).toBe(2_000_000);
    expect(planPrice(FOREVER_PLAN, { club_price_city_forever: "900000" }, "dubai")).toBe(900_000);
  });

  it("turns an old 30-day or 12-month button into the forever purchase", () => {
    expect(offeredPlan("month")).toBe(FOREVER_PLAN);
    expect(offeredPlan("year")).toBe(FOREVER_PLAN);
    expect(offeredPlan("forever")).toBe(FOREVER_PLAN);
    expect(offeredPlan("week")).toBeUndefined();
    // Invoices already issued for the old plans are still honoured as bought.
    expect(getPlan("year")?.days).toBe(365);
  });

  it("says 'forever' instead of a date", () => {
    const forever = extendExpiry(null, FOREVER_DAYS);
    expect(untilText(forever)).toBe("навсегда");
    expect(untilText(forever, "en")).toBe("forever");
    expect(untilText("2027-03-01T12:00:00Z")).toBe("до 01.03.2027");
    expect(untilText("2027-03-01T12:00:00Z", "en")).toBe("until 01.03.2027");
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

describe("prices above one Stars invoice", () => {
  const year = getPlan("year")!;

  it("splits into as few nearly equal parts as the limit allows", () => {
    expect(splitStars(1500)).toEqual([1500]);
    expect(splitStars(100_000)).toEqual([100_000]);
    expect(splitStars(100_001)).toEqual([50_001, 50_000]);
    expect(splitStars(274_890)).toEqual([91_630, 91_630, 91_630]);
    expect(splitStars(200_002)).toEqual([66_668, 66_667, 66_667]);
    for (const total of [100_001, 274_890, 999_999, 10_000_000]) {
      const parts = splitStarsBy(total, 100_000);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
      expect(Math.max(...parts)).toBeLessThanOrEqual(100_000);
      expect(parts).toHaveLength(Math.ceil(total / 100_000));
    }
    expect(splitStars(0)).toEqual([]);
    expect(starsPayable(100_000)).toBe(true);
    expect(starsPayable(100_001)).toBe(false);
  });

  it("round-trips a part payload and prices each part from the whole", () => {
    const raw = encodePartPayload(year, "saint-petersburg", 42, 274_890, 2, 3);
    const p = parsePartPayload(raw)!;
    expect(p).toMatchObject({ scope: "saint-petersburg", userId: 42, stars: 274_890, part: 2 });
    expect(partAmount(p)).toBe(91_630);
    // A part count that doesn't match the price is not a valid part.
    expect(partAmount({ stars: 274_890, part: 1, parts: 2 })).toBeNull();
    expect(parsePartPayload("clubx:year:all:42:274890:4:3")).toBeNull();
    expect(parsePartPayload("clubx:year:atlantis:42:274890:1:3")).toBeNull();
    expect(parsePartPayload(encodePayload(year, "all", 42, 1500))).toBeNull();
    expect(parsePayload(raw)).toBeNull();
    expect(nextPart({ parts: 3, paid: [1, 3] })).toBe(2);
  });

  it("keeps every part's invoice title within Telegram's 32 characters", () => {
    for (let part = 1; part <= 3; part++) {
      const inv = clubPartInvoicePayload(year, "saint-petersburg", 1, 274_890, part);
      expect(inv.title.length).toBeLessThanOrEqual(32);
      expect(inv.description.length).toBeLessThanOrEqual(255);
      expect(inv.prices[0].amount).toBe(91_630);
    }
    expect(() => clubPartInvoicePayload(year, "all", 1, 274_890, 4)).toThrow();
  });

  it("names the number of payments in Russian", () => {
    expect([1, 2, 5, 11, 21, 22, 100].map(fmtParts)).toEqual([
      "1 платёж",
      "2 платежа",
      "5 платежей",
      "11 платежей",
      "21 платёж",
      "22 платежа",
      "100 платежей",
    ]);
  });
});

describe("allowAccessRequest", () => {
  it("lets one request per guest through the window", async () => {
    const { allowAccessRequest, REQUEST_GRANT_WINDOW_MIN } = await import("./club");
    const t = 1_000_000;
    expect(await allowAccessRequest(901, t)).toBe(true);
    expect(await allowAccessRequest(901, t + 60_000)).toBe(false);
    expect(await allowAccessRequest(902, t + 60_000)).toBe(true);
    expect(await allowAccessRequest(901, t + REQUEST_GRANT_WINDOW_MIN * 60_000 + 1)).toBe(true);
  });
});

describe("the owner's prices for access forever", () => {
  it("keeps the roubles and works out USDT and Stars from the dollar rate", () => {
    expect(
      ownerForeverPriceSettings({ club_price_crypto_all_forever: "30500" }, 81.25, 0.013),
    ).toEqual({
      club_price_rub_all_forever: "650 000 ₽",
      club_price_usd_all_forever: "8000",
      club_price_forever: "615385",
      club_price_crypto_all_forever: "8000 USDT",
      club_price_rub_city_forever: "200 000 ₽",
      club_price_usd_city_forever: "2462",
      club_price_city_forever: "189385",
    });
  });
});
