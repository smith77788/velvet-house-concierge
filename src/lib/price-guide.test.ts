import { describe, expect, it } from "vitest";
import { priceGuideLabel, priceGuideOf, priceGuideShort } from "./price-guide";

describe("price guide", () => {
  it("accepts only a complete positive amount", () => {
    expect(priceGuideOf(null, "RUB", "2h")).toBeNull();
    expect(priceGuideOf(0, "RUB", "2h")).toBeNull();
    expect(priceGuideOf(-5, "RUB", "2h")).toBeNull();
    expect(priceGuideOf(10.5, "RUB", "2h")).toBeNull();
    expect(priceGuideOf("30000", "XXX", "nope")).toEqual({
      from: 30000,
      currency: "RUB",
      unit: "2h",
    });
  });

  it("formats in every language", () => {
    const g = priceGuideOf(30000, "RUB", "2h")!;
    expect(priceGuideLabel(g, "ru")).toBe("от 30 000 ₽ за 2 часа");
    expect(priceGuideShort(g, "ru")).toBe("от 30 000 ₽");
    expect(priceGuideLabel(priceGuideOf(500, "USD", "hour")!, "en")).toBe("from $500 per hour");
    expect(priceGuideLabel(priceGuideOf(2000, "AED", "evening")!, "ar")).toBe(
      "من 2,000 AED للأمسية",
    );
  });
});

describe("sortByPriceGuide", () => {
  it("puts the cheapest first and 'on request' last", async () => {
    const { sortByPriceGuide } = await import("./price-guide");
    const rows = [
      { id: "a", priceGuide: null },
      { id: "b", priceGuide: priceGuideOf(50000, "RUB", "2h") },
      { id: "c", priceGuide: priceGuideOf(500, "USD", "hour") },
      { id: "d", priceGuide: priceGuideOf(30000, "RUB", "2h") },
    ];
    expect(sortByPriceGuide(rows).map((r) => r.id)).toEqual(["d", "b", "c", "a"]);
  });
});
