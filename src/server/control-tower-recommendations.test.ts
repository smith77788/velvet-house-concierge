import { describe, expect, it } from "vitest";
import {
  buildCityConversionInsights,
  buildProfileRankingRecommendations,
} from "./control-tower-recommendations";

describe("control tower recommendation adapter", () => {
  it("explains profile rank from aggregate conversion signals only", () => {
    const rows = buildProfileRankingRecommendations([
      {
        profileId: "pstrong",
        name: "A",
        views: 100,
        leads: 20,
        answered: 18,
        quotes: 12,
        payments: 8,
      },
      { profileId: "pweak", name: "B", views: 100, leads: 0, answered: 0, quotes: 0, payments: 0 },
    ]);
    expect(rows[0]).toMatchObject({ profileId: "pstrong", rank: 1, confidence: "high" });
    expect(rows[0].explanations.join(" ")).toContain("заявки");
    expect(JSON.stringify(rows)).not.toMatch(/telegram|contact|message|user.?id/i);
  });

  it("prioritises cities with enough volume and low answer conversion", () => {
    const rows = buildCityConversionInsights([
      { city: "Dubai", leads: 10, answered: 2, quotes: 1, payments: 0, medianResponseMinutes: 90 },
      {
        city: "Abu Dhabi",
        leads: 2,
        answered: 0,
        quotes: 0,
        payments: 0,
        medianResponseMinutes: null,
      },
    ]);
    expect(rows[0]).toMatchObject({ city: "Dubai", priority: "high" });
    expect(rows[0].recommendation).toContain("SLA");
  });
});
