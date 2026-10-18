import { describe, expect, it } from "vitest";
import { planMultiCityItinerary } from "./multi-city-planner";

describe("multi-city planner", () => {
  it("accepts consecutive Dubai and Abu Dhabi legs and keeps availability unconfirmed", () => {
    const result = planMultiCityItinerary({
      legs: [
        {
          citySlug: "dubai",
          startAt: "2026-10-20T10:00:00+04:00",
          endAt: "2026-10-20T13:00:00+04:00",
        },
        {
          citySlug: "abu-dhabi",
          startAt: "2026-10-20T16:00:00+04:00",
          endAt: "2026-10-20T19:00:00+04:00",
        },
      ],
    });

    expect(result.status).toBe("needs_concierge");
    expect(result.citySlugs).toEqual(["dubai", "abu-dhabi"]);
    expect(result.issues).toEqual([]);
    expect(result.availability).toBe("not_checked");
    expect(result.rescue.actions.map((action) => action.type)).toEqual(["confirm_transfer"]);
  });

  it("detects overlap independently of the order entered by the user", () => {
    const result = planMultiCityItinerary({
      legs: [
        {
          citySlug: "abu-dhabi",
          startAt: "2026-10-20T12:00:00+04:00",
          endAt: "2026-10-20T15:00:00+04:00",
        },
        {
          citySlug: "dubai",
          startAt: "2026-10-20T10:00:00+04:00",
          endAt: "2026-10-20T13:00:00+04:00",
        },
      ],
    });

    expect(result.status).toBe("conflict");
    expect(result.issues).toContainEqual({
      code: "overlap",
      legIndexes: [1, 0],
      messageKey: "multiCityPlanner.overlap",
    });
    expect(result.rescue.actions.map((action) => action.type)).toContain("choose_one_city");
  });

  it("offers a bounded rescue action when the inter-city buffer is too short", () => {
    const result = planMultiCityItinerary({
      defaultTransferBufferMinutes: 90,
      legs: [
        {
          citySlug: "dubai",
          startAt: "2026-10-20T10:00:00+04:00",
          endAt: "2026-10-20T13:00:00+04:00",
        },
        {
          citySlug: "abu-dhabi",
          startAt: "2026-10-20T13:30:00+04:00",
          endAt: "2026-10-20T15:00:00+04:00",
        },
      ],
    });

    expect(result.status).toBe("conflict");
    expect(result.issues).toContainEqual({
      code: "transfer_buffer",
      legIndexes: [0, 1],
      messageKey: "multiCityPlanner.transfer_buffer",
      minutes: 60,
    });
    expect(result.rescue.actions).toContainEqual({
      type: "move_leg_later",
      legIndex: 1,
      minimumMinutes: 60,
      messageKey: "multiCityPlanner.rescueMoveLater",
    });
  });

  it("rejects unknown cities and timestamps without an explicit zone", () => {
    const result = planMultiCityItinerary({
      legs: [
        { citySlug: "unknown", startAt: "2026-10-20T10:00:00", endAt: "2026-10-20T11:00:00" },
        { citySlug: "dubai", startAt: "2026-10-20T10:00:00", endAt: "2026-10-20T11:00:00" },
      ],
    });

    expect(result.status).toBe("conflict");
    expect(result.issues.map((entry) => entry.code)).toEqual(["unknown_city", "invalid_timestamp"]);
  });

  it("flags a timezone mismatch without turning it into a false availability claim", () => {
    const result = planMultiCityItinerary({
      legs: [
        {
          citySlug: "dubai",
          startAt: "2026-10-20T10:00:00+03:00",
          endAt: "2026-10-20T11:00:00+03:00",
        },
      ],
    });

    expect(result.status).toBe("needs_concierge");
    expect(result.issues[0]?.code).toBe("timezone_mismatch");
    expect(result.availability).toBe("not_checked");
  });
});
