import { describe, expect, it } from "vitest";
import { normalizeStudioAvailability, studioAvailabilityKey } from "./studio";

describe("studio availability mutations", () => {
  const today = "2026-10-15";
  const profileId = "00000000-0000-4000-8000-000000000001";

  it("deduplicates dates, lets free win, and ignores dates outside the horizon", () => {
    expect(
      normalizeStudioAvailability(
        profileId,
        {
          busy: ["2026-10-16", "2026-10-16", "2027-01-01"],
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
    ).toBe(
      `legacy:${profileId}:2026-10-19,2026-10-20:2026-10-21`,
    );
  });
});
