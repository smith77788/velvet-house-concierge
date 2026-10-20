import { describe, expect, it } from "vitest";
import { blockedBy } from "./outreach-guard";

describe("outreach guard", () => {
  const at = new Date("2026-01-01");
  it("only a suspected minor blocks the bot's own messages", () => {
    expect(blockedBy([])).toBe(false);
    expect(blockedBy([{ reason: "minor_suspected", at }])).toBe(true);
    for (const reason of ["erased", "complaint", "bot_blocked", "opt_out_button", "legal"]) {
      expect(blockedBy([{ reason, at }])).toBe(false);
    }
  });
});
