import { describe, expect, it } from "vitest";
import { quickDates } from "./quick-dates";

const T = { today: "T", tomorrow: "M", saturday: "S" };

describe("quickDates", () => {
  it("offers today, tomorrow and the coming Saturday mid-week", () => {
    expect(quickDates(T, "2026-12-09")).toEqual([
      { value: "2026-12-09", label: "T" },
      { value: "2026-12-10", label: "M" },
      { value: "2026-12-12", label: "S" },
    ]);
  });
  it("drops Saturday when it is today or tomorrow", () => {
    expect(quickDates(T, "2026-12-11")).toHaveLength(2); // Friday
    expect(quickDates(T, "2026-12-12")).toHaveLength(2); // Saturday
  });
  it("rolls over month ends", () => {
    expect(quickDates(T, "2026-12-31")[1].value).toBe("2027-01-01");
  });
});
