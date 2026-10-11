import { describe, expect, it } from "vitest";
import { allowEvent, MAX_TRACKED_EVENT_KEYS } from "./analytics.server";

describe("allowEvent", () => {
  it("evicts old active keys instead of growing without a bound", () => {
    const t = 3_000_000;
    const key = "analytics-bounded-original";
    for (let i = 0; i < 120; i++) expect(allowEvent(key, t)).toBe(true);
    for (let i = 0; i < MAX_TRACKED_EVENT_KEYS; i++) {
      expect(allowEvent(`analytics-rotating-${i}`, t)).toBe(true);
    }
    // The original key was evicted under pressure, so it starts a fresh window.
    expect(allowEvent(key, t)).toBe(true);
  });
});
