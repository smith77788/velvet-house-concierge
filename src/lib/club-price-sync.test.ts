import { describe, expect, it } from "vitest";
import { fmtRubPrice, parsePrice, syncPrices } from "./club-price-sync";

const rates = { starUsd: 0.013, usdRub: 80 };
const empty = { stars: "", usd: "", rub: "" };

describe("closed-catalogue prices in step", () => {
  it("reads prices however the owner types them", () => {
    expect(parsePrice("12 000 ₽")).toBe(12000);
    expect(parsePrice("19,5")).toBe(19.5);
    expect(parsePrice("120 $")).toBe(120);
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("abc")).toBeNull();
    expect(fmtRubPrice(1564)).toBe("1 560 ₽");
  });

  it("fills USDT and roubles from Stars", () => {
    expect(syncPrices("stars", "1500", empty, rates)).toEqual({
      stars: "1500",
      usd: "19.5",
      rub: "1 560 ₽",
    });
  });

  it("fills Stars and roubles from USDT, and both from roubles", () => {
    expect(syncPrices("usd", "26", empty, rates)).toEqual({
      stars: "2000",
      usd: "26",
      rub: "2 080 ₽",
    });
    expect(syncPrices("rub", "2 080 ₽", empty, rates)).toEqual({
      stars: "2000",
      usd: "26",
      rub: "2 080 ₽",
    });
  });

  it("leaves the others alone while the value is not a number yet", () => {
    const cur = { stars: "1500", usd: "19.5", rub: "1 560 ₽" };
    expect(syncPrices("stars", "", cur, rates)).toEqual({ ...cur, stars: "" });
  });

  it("without a rouble rate keeps roubles as typed", () => {
    const r = syncPrices(
      "stars",
      "1000",
      { ...empty, rub: "900 ₽" },
      { starUsd: 0.013, usdRub: null },
    );
    expect(r).toEqual({ stars: "1000", usd: "13", rub: "900 ₽" });
    expect(syncPrices("rub", "1000", empty, { starUsd: 0.013, usdRub: null })).toEqual({
      ...empty,
      rub: "1000",
    });
  });
});
