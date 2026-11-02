import { describe, expect, it } from "vitest";
import { shouldNotify } from "./ban-gate";

describe("ban gate notice", () => {
  it("tells a blocked guest once per six hours, not on every message", () => {
    const t = 1_000_000;
    expect(shouldNotify(9001, t)).toBe(true);
    expect(shouldNotify(9001, t + 60_000)).toBe(false);
    expect(shouldNotify(9002, t + 60_000)).toBe(true);
    expect(shouldNotify(9001, t + 6 * 3600_000 + 1)).toBe(true);
  });
});
