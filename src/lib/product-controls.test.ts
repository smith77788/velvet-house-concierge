import { describe, expect, it } from "vitest";
import {
  buildNotificationPlan,
  compareRequestDuplicates,
  evaluatePolicyBoundary,
  evaluatePreferenceFirewall,
} from "./product-controls";

describe("product controls", () => {
  it("blocks explicit hard preferences and allows a transparent travel fallback", () => {
    const base = {
      citySlugs: ["moscow"],
      languages: ["English"],
      travelAvailable: true,
      availability: "available" as const,
      trustStatus: "verified" as const,
      priceFromMinor: 100,
      priceCurrency: "USD",
    };
    expect(
      evaluatePreferenceFirewall(base, { citySlugs: ["dubai"], travelAllowed: true }).allowed,
    ).toBe(true);
    expect(
      evaluatePreferenceFirewall(
        { ...base, travelAvailable: false },
        { citySlugs: ["dubai"], travelAllowed: true },
      ).blockers,
    ).toContain("city");
    expect(evaluatePreferenceFirewall(base, { languages: ["Arabic"] }).blockers).toContain(
      "language",
    );
  });

  it("recognizes duplicate explicit requests without cross-user inference", () => {
    const base = {
      actorKey: "user-a",
      profileId: "p1",
      city: "Dubai",
      date: "2026-10-20",
      duration: "2h",
      createdAt: "2026-10-15T10:00:00Z",
    };
    expect(
      compareRequestDuplicates(base, { ...base, language: "en", createdAt: "2026-10-15T11:00:00Z" })
        .likelyDuplicate,
    ).toBe(true);
    expect(compareRequestDuplicates(base, { ...base, actorKey: "user-b" }).reason).toBe(
      "different_actor",
    );
  });

  it("escalates unknown policy inputs instead of approving them", () => {
    const config = {
      version: "ae-v1",
      supportedCountries: ["AE"],
      supportedCities: ["dubai"],
      allowedRequestKinds: ["concierge"],
    };
    expect(
      evaluatePolicyBoundary(
        {
          countryCode: "AE",
          citySlug: "dubai",
          requestKind: "concierge",
          ageGateConfirmed: true,
          publicationConsentConfirmed: true,
        },
        config,
      ).status,
    ).toBe("allowed");
    expect(
      evaluatePolicyBoundary(
        {
          countryCode: "AE",
          citySlug: "dubai",
          requestKind: "concierge",
          ageGateConfirmed: false,
          publicationConsentConfirmed: true,
        },
        config,
      ).status,
    ).toBe("human_review");
    expect(
      evaluatePolicyBoundary(
        {
          countryCode: "XX",
          citySlug: "dubai",
          requestKind: "concierge",
          ageGateConfirmed: true,
          publicationConsentConfirmed: true,
        },
        config,
      ).status,
    ).toBe("blocked");
  });

  it("keeps lock-screen copy neutral and respects quiet hours", () => {
    const plan = buildNotificationPlan(
      "payment_update",
      {
        neutralMode: true,
        quietHours: { from: 22, to: 7 },
        allowedChannels: ["telegram", "in_app"],
      },
      23,
    );
    expect(plan.channels).toEqual(["in_app"]);
    expect(plan.body).not.toMatch(/Dubai|price|profile/i);
  });
});
