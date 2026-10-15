import { describe, expect, it } from "vitest";
import {
  normalizeStudioAvailability,
  normalizeStudioProfileUpdate,
  studioAvailabilityKey,
  studioProfileKey,
} from "./studio";

describe("studio availability mutations", () => {
  const today = "2026-10-15";
  const profileId = "00000000-0000-4000-8000-000000000001";

  it("deduplicates dates, lets free win, and ignores dates outside the horizon", () => {
    expect(
      normalizeStudioAvailability(
        profileId,
        {
          busy: ["2026-10-16", "2026-10-16", "2027-01-14"],
          free: ["2026-10-16", "2026-10-17", "2026-10-17"],
        },
        today,
      ),
    ).toEqual({
      profileId,
      busy: [],
      free: ["2026-10-16", "2026-10-17"],
    });
  });

  it("creates a stable fallback key for retries", () => {
    expect(
      studioAvailabilityKey(profileId, {
        busy: ["2026-10-20", "2026-10-19"],
        free: ["2026-10-21"],
      }),
    ).toMatch(/^legacy:[a-f0-9]{64}$/);
  });
});

describe("studio profile controls", () => {
  const profileId = "00000000-0000-4000-8000-000000000001";

  it("normalizes city locations and keeps one primary city", () => {
    expect(
      normalizeStudioProfileUpdate(profileId, {
        availability: "limited",
        travelAvailable: true,
        locations: [
          { citySlug: "DUBAI", primary: false, order: 4 },
          { citySlug: "abu-dhabi", primary: true, order: 1 },
        ],
      }),
    ).toMatchObject({
      profileId,
      locations: [
        { citySlug: "abu-dhabi", primary: true },
        { citySlug: "dubai", primary: false },
      ],
    });
  });

  it("rejects an unknown or duplicate city before SQL", () => {
    expect(() =>
      normalizeStudioProfileUpdate(profileId, {
        availability: "available",
        travelAvailable: true,
        locations: [{ citySlug: "not-a-city", primary: true, order: 0 }],
      }),
    ).toThrow("UNKNOWN_CITY");
    expect(() =>
      normalizeStudioProfileUpdate(profileId, {
        availability: "available",
        travelAvailable: true,
        locations: [
          { citySlug: "dubai", primary: true, order: 0 },
          { citySlug: "DUBAI", primary: false, order: 1 },
        ],
      }),
    ).toThrow("DUPLICATE_CITY");
  });

  it("creates a stable idempotency key for equivalent profile payloads", () => {
    const one = studioProfileKey(profileId, {
      availability: "available",
      travelAvailable: true,
      locations: [{ citySlug: "dubai", primary: true, order: 0 }],
    });
    const two = studioProfileKey(profileId, {
      availability: "available",
      travelAvailable: true,
      locations: [{ citySlug: "DUBAI", primary: true, order: 3 }],
    });
    expect(one).toBe(two);
    expect(one).toMatch(/^profile:[a-f0-9]{64}$/);
  });
});
