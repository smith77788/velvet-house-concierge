import { describe, expect, it } from "vitest";
import { retentionDays } from "./retention";

describe("retentionDays", () => {
  it("defaults to 180 days and lets 0 switch cleanup off", () => {
    expect(retentionDays(undefined)).toBe(180);
    expect(retentionDays("")).toBe(180);
    expect(retentionDays("30")).toBe(30);
    expect(retentionDays("0")).toBe(0);
    expect(retentionDays("abc")).toBe(180);
    expect(retentionDays("-1")).toBe(180);
    expect(retentionDays("30.5")).toBe(180);
  });
});
