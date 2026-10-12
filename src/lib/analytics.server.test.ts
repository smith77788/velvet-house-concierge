import { describe, expect, it } from "vitest";
import { isSafeAnalyticsDimension } from "./analytics.server";
import { allowEvent, MAX_TRACKED_EVENT_KEYS } from "@/server/analytics-limit";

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

describe("analytics privacy allowlist", () => {
  it("allows internal dimensions but rejects names and Telegram IDs", () => {
    expect(isSafeAnalyticsDimension("550e8400-e29b-41d4-a716-446655440000", "profile")).toBe(true);
    expect(isSafeAnalyticsDimension("moscow-city", "city")).toBe(true);
    expect(isSafeAnalyticsDimension("Jane Doe", "profile")).toBe(false);
    expect(isSafeAnalyticsDimension("123456789", "city")).toBe(false);
  });
});
