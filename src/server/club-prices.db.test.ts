import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// A Stars price set in the bot brings USDT and roubles along (real Postgres,
// the Central Bank feed faked).
const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("closed-catalogue prices follow Stars (real DB)", () => {
  let db: typeof import("./db");
  let prices: typeof import("./club-prices");
  let cbrUp = true;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "club_prices");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        cbrUp
          ? new Response(
              JSON.stringify({ Date: "2026-10-14T11:30:00+03:00", Valute: { USD: { Value: 80 } } }),
            )
          : new Response("down", { status: 503 }),
      ),
    );
    db = await import("./db");
    await db.ensureSchema();
    prices = await import("./club-prices");
  });

  afterAll(async () => {
    await db.sql().end();
    vi.unstubAllGlobals();
  });

  it("saves USDT and roubles for the same plan", async () => {
    expect(await prices.alignPricesToStars("club_price_forever", 1500)).toEqual({
      usd: "19.5",
      rub: "1 560 ₽",
    });
    const s = await db.getSettings();
    expect(s.club_price_usd_all_forever).toBe("19.5");
    expect(s.club_price_rub_all_forever).toBe("1 560 ₽");
  });

  it("uses the owner's own rates when set", async () => {
    await db.setSetting("club_star_usd", "0.02");
    await db.setSetting("club_usd_rub", "90");
    expect(await prices.alignPricesToStars("club_price_city_forever", 1000)).toEqual({
      usd: "20",
      rub: "1 800 ₽",
    });
  });

  it("leaves roubles alone when no rate is known, and ignores other keys", async () => {
    await db.setSetting("club_usd_rub", "");
    cbrUp = false;
    // A fresh module: no cached Central Bank rate.
    vi.resetModules();
    const fresh = await import("./club-prices");
    await db.setSetting("club_price_rub_city_forever", "700 ₽");
    expect(await fresh.alignPricesToStars("club_price_city_forever", 500)).toEqual({
      usd: "10",
      rub: null,
    });
    expect((await db.getSettings()).club_price_rub_city_forever).toBe("700 ₽");
    expect(await fresh.alignPricesToStars("telegram", 5)).toBeNull();
  });
});
