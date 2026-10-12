import { describe, expect, it } from "vitest";
import { availabilityForCityOnDate, normalizeMultiCityAvailability } from "./availability";

describe("multi-city availability contract", () => {
  it("normalizes, deduplicates, and sorts valid city windows", () => {
    const contract = normalizeMultiCityAvailability({
      defaultStatus: "limited",
      travelAvailable: true,
      windows: [
        { citySlug: " Moscow ", status: "available", from: "2026-06-10", to: null },
        { citySlug: "moscow", status: "available", from: "2026-06-10" },
        { citySlug: "dubai", status: "unavailable", from: "not-a-date" },
        { citySlug: "dubai", status: "available", from: "2026-06-01", to: "2026-06-05" },
      ],
    });

    expect(contract).toMatchObject({ version: 1, defaultStatus: "limited", travelAvailable: true });
    expect(contract.windows).toEqual([
      { citySlug: "dubai", status: "available", from: "2026-06-01", to: "2026-06-05" },
      { citySlug: "moscow", status: "available", from: "2026-06-10", to: null },
    ]);
  });

  it("uses the newest matching window and preserves the legacy fallback", () => {
    const contract = normalizeMultiCityAvailability({
      defaultStatus: "limited",
      travelAvailable: false,
      windows: [
        { citySlug: "moscow", status: "available", from: "2026-06-01", to: "2026-06-30" },
        { citySlug: "moscow", status: "unavailable", from: "2026-06-15", to: "2026-06-20" },
      ],
    });

    expect(availabilityForCityOnDate(contract, "moscow", "2026-06-10")).toBe("available");
    expect(availabilityForCityOnDate(contract, "moscow", "2026-06-16")).toBe("unavailable");
    expect(availabilityForCityOnDate(contract, "sochi", "2026-06-16")).toBe("limited");
    expect(availabilityForCityOnDate(contract, "unknown", "2026-06-16")).toBe("unavailable");
  });

  it("discards malformed windows without throwing at the boundary", () => {
    const contract = normalizeMultiCityAvailability({
      defaultStatus: "available",
      travelAvailable: true,
      windows: [
        null,
        { citySlug: "moscow" },
        { citySlug: "dubai", status: "available", from: "2026-06-01", to: 42 },
      ] as never,
    });

    expect(contract.windows).toEqual([]);
  });

  it("treats a malformed windows container as empty", () => {
    const contract = normalizeMultiCityAvailability({
      defaultStatus: "limited",
      travelAvailable: false,
      windows: { citySlug: "moscow" } as never,
    });

    expect(contract.windows).toEqual([]);
    expect(contract.defaultStatus).toBe("limited");
  });
});
