import { describe, expect, it } from "vitest";
import { autoMove } from "./deals";

// Automatic moves of the deal funnel.

describe("autoMove", () => {
  const t0 = new Date("2026-01-01T00:00:00Z");
  const later = new Date("2026-01-02T00:00:00Z");
  const none = { lastLeadAt: null, lastClosedAt: null };
  it("only moves forward", () => {
    expect(autoMove(null, "contact", none)).toBe("contact");
    expect(autoMove({ stage: "offer", stageAt: t0, manual: false }, "contact", none)).toBeNull();
    expect(autoMove({ stage: "contact", stageAt: t0, manual: false }, "offer", none)).toBe("offer");
  });
  it("loses only from talks, reopens only on a newer request", () => {
    expect(autoMove({ stage: "offer", stageAt: t0, manual: false }, "lost", none)).toBeNull();
    expect(autoMove({ stage: "talks", stageAt: t0, manual: false }, "lost", none)).toBe("lost");
    const won = { stage: "won" as const, stageAt: t0, manual: false };
    expect(autoMove(won, "talks", { lastLeadAt: t0, lastClosedAt: null })).toBeNull();
    expect(autoMove(won, "talks", { lastLeadAt: later, lastClosedAt: null })).toBe("talks");
  });
  it("respects a manager's choice until a newer request", () => {
    const manual = { stage: "interest" as const, stageAt: t0, manual: true };
    expect(autoMove(manual, "offer", none)).toBeNull();
    expect(autoMove(manual, "talks", { lastLeadAt: later, lastClosedAt: null })).toBe("talks");
    expect(autoMove(manual, "won", { lastLeadAt: t0, lastClosedAt: later })).toBe("won");
  });
});
