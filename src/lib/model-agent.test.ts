import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, decide, durationKey, normalizeRules, weekdayOf } from "./model-agent";

const none = new Set<string>();

describe("model agent", () => {
  it("repairs stored rules", () => {
    expect(normalizeRules(null)).toEqual(DEFAULT_RULES);
    const r = normalizeRules({ days: [6, 1, 1, 9], durations: ["3h", "x"], pausedUntil: "bad" });
    expect(r.days).toEqual([1, 6]);
    expect(r.durations).toEqual(["3h"]);
    expect(r.pausedUntil).toBeNull();
  });

  it("reads days and durations", () => {
    expect(weekdayOf("2026-10-19")).toBe(0); // Monday
    expect(weekdayOf("2026-10-25")).toBe(6); // Sunday
    expect(durationKey("3 часа")).toBe("3h");
    expect(durationKey("Weekend")).toBe("weekend");
    expect(durationKey("часик")).toBeNull();
  });

  it("declines what is outside her rules, with the reason", () => {
    const rules = {
      ...DEFAULT_RULES,
      days: [4, 5],
      durations: ["3h" as const, "evening" as const],
    };
    const sun = decide(rules, { day: "2026-10-25", duration: "3 часа", busyDays: none });
    expect(sun).toMatchObject({ kind: "decline" });
    expect(sun.kind === "decline" && sun.reason).toContain("воскресеньям");
    const long = decide(rules, { day: "2026-10-23", duration: "24 часа", busyDays: none });
    expect(long.kind === "decline" && long.reason).toContain("24 часа");
    const busy = decide(DEFAULT_RULES, {
      day: "2026-10-23",
      duration: null,
      busyDays: new Set(["2026-10-23"]),
    });
    expect(busy.kind === "decline" && busy.reason).toContain("23 октября");
    const paused = decide(
      { ...DEFAULT_RULES, pausedUntil: "2026-10-30" },
      { day: "2026-10-23", duration: null, busyDays: none },
    );
    expect(paused.kind === "decline" && paused.reason).toContain("30 октября");
  });

  it("asks her, or confirms for her when she allowed it", () => {
    const req = { day: "2026-10-23", duration: "3 часа", busyDays: none };
    expect(decide(DEFAULT_RULES, req)).toEqual({ kind: "ask" });
    expect(decide({ ...DEFAULT_RULES, autoConfirm: true }, req)).toEqual({ kind: "confirm" });
    // No date: she decides herself even with auto-confirm.
    expect(decide({ ...DEFAULT_RULES, autoConfirm: true }, { ...req, day: null })).toEqual({
      kind: "ask",
    });
    expect(decide({ ...DEFAULT_RULES, enabled: false }, req)).toEqual({ kind: "off" });
  });
});
