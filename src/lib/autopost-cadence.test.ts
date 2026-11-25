import { describe, expect, it } from "vitest";
import { autopostTimesError } from "./autopost-cadence";

describe("autopilot schedule spacing", () => {
  it("accepts the spread-out defaults, a single slot and disabled publishing", () => {
    for (const value of [undefined, "", "0", "13:00", "01:00, 13:00, 19:00, 22:30", "12:00;14:00"])
      expect(autopostTimesError(value)).toBeNull();
  });
  it("rejects close times on the same day and across midnight", () => {
    for (const value of ["22:59, 23:01", "23:59, 00:01", "23:00, 00:59", "13:00, 13:00"])
      expect(autopostTimesError(value)).toContain("2 часа");
    expect(autopostTimesError("23:00, 01:00")).toBeNull();
  });
  it("does not silently extract a different schedule from malformed input", () => {
    for (const value of [
      "25:00",
      "13:60",
      "13:00 tomorrow",
      "99:13:00",
      "1:00,2:00,3:00,4:00,5:00,6:00,7:00",
    ])
      expect(autopostTimesError(value)).not.toBeNull();
  });
});
