import { describe, expect, it } from "vitest";
import { nextSaturday, urgencyOf } from "./calendar";

describe("quick dates", () => {
  it("finds the nearest Saturday", () => {
    expect(nextSaturday("2026-10-12")).toBe("2026-10-17"); // Monday
    expect(nextSaturday("2026-10-17")).toBe("2026-10-17"); // Saturday
    expect(nextSaturday("2026-10-18")).toBe("2026-10-24"); // Sunday
  });
  it("marks today and tomorrow", () => {
    expect(urgencyOf("2026-10-12", "2026-10-12")).toBe("today");
    expect(urgencyOf("2026-10-13", "2026-10-12")).toBe("tomorrow");
    expect(urgencyOf("2026-10-20", "2026-10-12")).toBeNull();
    expect(urgencyOf("завтра", "2026-10-12")).toBeNull();
  });
});
