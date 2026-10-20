import { describe, expect, it } from "vitest";
import { blockedBy } from "./outreach-guard";

describe("outreach guard", () => {
  const at = (d: string) => new Date(d);
  it("blocks unsolicited messages for anyone on the stop list", () => {
    expect(blockedBy([], "unsolicited")).toBe(false);
    expect(blockedBy([{ reason: "bot_blocked", at: at("2026-01-01") }], "unsolicited")).toBe(true);
  });
  it("lets a later request lift a liftable reason, never a final one", () => {
    const asked = at("2026-02-01");
    expect(
      blockedBy([{ reason: "opt_out_button", at: at("2026-01-01") }], "requested", asked),
    ).toBe(false);
    expect(
      blockedBy([{ reason: "opt_out_button", at: at("2026-03-01") }], "requested", asked),
    ).toBe(true);
    expect(blockedBy([{ reason: "erased", at: at("2026-01-01") }], "requested", asked)).toBe(true);
    expect(
      blockedBy([{ reason: "minor_suspected", at: at("2026-01-01") }], "requested", asked),
    ).toBe(true);
  });
});
