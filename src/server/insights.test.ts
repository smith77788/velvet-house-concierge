import { describe, expect, it } from "vitest";
import { conversionPercent, EMPTY_INSIGHTS, summarizeOperationalFunnel } from "./insights";

describe("operational insights contract", () => {
  it("keeps conversion rates honest when the denominator is empty", () => {
    expect(conversionPercent(0, 0)).toBeNull();
    expect(conversionPercent(1, 3)).toBe(33.3);
    expect(conversionPercent(2, 4)).toBe(50);
  });

  it("separates request-room payments from catalogue payments", () => {
    const funnel = summarizeOperationalFunnel({
      visitors: 100,
      leads: 20,
      answered: 18,
      quotes: 12,
      requestPayments: 7,
      paid: 4,
      done: 6,
      coverage: "request-room",
    });
    expect(funnel).toMatchObject({ quotes: 12, requestPayments: 7, paid: 4 });
    expect(funnel.coverage).toBe("request-room");
  });

  it("returns a stable empty contract for an unavailable database", () => {
    expect(EMPTY_INSIGHTS(30)).toMatchObject({
      days: 30,
      funnel: {
        visitors: 0,
        leads: 0,
        answered: 0,
        quotes: 0,
        requestPayments: 0,
        coverage: "legacy-leads",
      },
      latency: { sample: 0, medianMinutes: null, p90Minutes: null },
      retention: { withRequests: 0, returning: 0, returnRate: null },
      payments: { refunds: 0, refundedStars: 0 },
    });
  });
});
