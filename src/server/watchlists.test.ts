import { describe, expect, it } from "vitest";
import { normaliseWatchDay, validWatchDay } from "./watchlists";

describe("availability watchlists", () => {
  it("accepts an optional day only inside the calendar horizon", () => {
    expect(normaliseWatchDay(null)).toBeNull();
    expect(normaliseWatchDay("2026-05-04")).toBe("2026-05-04");
    expect(normaliseWatchDay("not-a-date")).toBeNull();
    expect(validWatchDay("2026-05-04", "2026-05-01")).toBe(true);
    expect(validWatchDay("2026-05-01", "2026-05-01")).toBe(true);
    expect(validWatchDay("2026-08-01", "2026-05-01")).toBe(false);
  });
});
