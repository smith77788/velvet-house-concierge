import { describe, expect, it } from "vitest";
import { dueStep } from "./welcome";

describe("welcome series timing", () => {
  it("waits for each step's age and for the gap after the previous one", () => {
    expect(dueStep(0, 0.5, null)).toBeNull();
    expect(dueStep(0, 1, null)).toBe(1);
    expect(dueStep(1, 30, 5)).toBeNull();
    expect(dueStep(1, 30, 21)).toBe(2);
    expect(dueStep(2, 50, 21)).toBeNull();
    expect(dueStep(2, 72, 21)).toBe(3);
    expect(dueStep(3, 500, 100)).toBeNull();
  });
});
