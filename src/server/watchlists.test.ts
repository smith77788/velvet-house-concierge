import { describe, expect, it } from "vitest";
import {
  normaliseWatchDay,
  selectAvailabilityWatchers,
  validWatchDay,
  type AvailabilityWatchNotificationRow,
} from "./watchlists";

describe("availability watchlists", () => {
  it("accepts an optional day only inside the calendar horizon", () => {
    expect(normaliseWatchDay(null)).toBeNull();
    expect(normaliseWatchDay("2026-05-04")).toBe("2026-05-04");
    expect(normaliseWatchDay("not-a-date")).toBeNull();
    expect(validWatchDay("2026-05-04", "2026-05-01")).toBe(true);
    expect(validWatchDay("2026-05-01", "2026-05-01")).toBe(true);
    expect(validWatchDay("2026-08-01", "2026-05-01")).toBe(false);
  });

  it("selects only active watchers for the profile and released dates", () => {
    const rows: AvailabilityWatchNotificationRow[] = [
      { watchId: "any", userId: 1, profileId: "p1", requestedDay: null, status: "active" },
      {
        watchId: "exact",
        userId: 2,
        profileId: "p1",
        requestedDay: "2026-05-04",
        status: "active",
      },
      {
        watchId: "other-day",
        userId: 3,
        profileId: "p1",
        requestedDay: "2026-05-05",
        status: "active",
      },
      { watchId: "cancelled", userId: 4, profileId: "p1", requestedDay: null, status: "cancelled" },
      { watchId: "foreign", userId: 5, profileId: "p2", requestedDay: null, status: "active" },
    ];

    expect(
      selectAvailabilityWatchers(rows, "p1", ["2026-05-04"]).map((row) => row.watchId),
    ).toEqual(["any", "exact"]);
  });

  it("is deterministic and deduplicates repeated watch rows", () => {
    const row: AvailabilityWatchNotificationRow = {
      watchId: "same",
      userId: 1,
      profileId: "p1",
      requestedDay: null,
      status: "active",
    };
    expect(selectAvailabilityWatchers([row, row], "p1", ["2026-05-04"])).toEqual([row]);
  });
});
