import { describe, expect, it } from "vitest";
import {
  computeCityLiquidity,
  computeProfileQuality,
  suggestFlexibleWindows,
} from "./product-signals";

describe("product signals", () => {
  it("weights verified, fresh and explicit quality evidence", () => {
    const signal = computeProfileQuality(
      {
        trustStatus: "verified",
        ageConfirmed: true,
        consentConfirmed: true,
        photosUnique: true,
        videoFresh: true,
        updatedAt: "2026-10-14T10:00:00Z",
        responseMinutes: 10,
        availability: "available",
      },
      new Date("2026-10-15T10:00:00Z").getTime(),
    );
    expect(signal.band).toBe("strong");
    expect(signal.score).toBeGreaterThan(70);
    expect(signal.reasons).toEqual(expect.arrayContaining(["trust", "photos", "video"]));
  });

  it("keeps liquidity as an aggregate, explainable city metric", () => {
    const signal = computeCityLiquidity({
      citySlug: "dubai",
      publishedProfiles: 10,
      availableProfiles: 8,
      leads: 12,
      completedLeads: 8,
      lostLeads: 1,
    });
    expect(signal.demandSupplyRatio).toBe(1.2);
    expect(signal.completionRate).toBeCloseTo(2 / 3);
    expect(signal.tier).toBe("healthy");
  });

  it("suggests only explicit nearby known windows", () => {
    expect(
      suggestFlexibleWindows("2026-10-20", [
        { date: "2026-10-19", status: "available" },
        { date: "2026-10-21", status: "limited" },
        { date: "2026-10-22", status: "unknown" },
      ]),
    ).toEqual([
      { date: "2026-10-19", status: "available" },
      { date: "2026-10-21", status: "limited" },
    ]);
  });
});
