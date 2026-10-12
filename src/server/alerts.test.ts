import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeError, reportError, resetAlertsForTest, shouldAlert } from "./alerts";

describe("shouldAlert", () => {
  beforeEach(() => resetAlertsForTest());

  it("sends the same error once per half hour", () => {
    const t = 1_000_000_000;
    expect(shouldAlert("boom", t)).toBe(true);
    expect(shouldAlert("boom", t + 60_000)).toBe(false);
    expect(shouldAlert("boom", t + 31 * 60_000)).toBe(true);
  });

  it("caps alerts per hour", () => {
    const t = 2_000_000_000;
    for (let i = 0; i < 10; i++) expect(shouldAlert(`e${i}`, t)).toBe(true);
    expect(shouldAlert("e10", t)).toBe(false);
    expect(shouldAlert("e11", t + 61 * 60_000)).toBe(true);
  });
});

describe("describeError", () => {
  it("includes the message and the first stack frame", () => {
    const text = describeError(new TypeError("bad"));
    expect(text).toMatch(/^TypeError: bad\n\s*at /);
  });

  it("always returns text for JSON values without a JSON representation", () => {
    expect(describeError(undefined)).toBe("undefined");
    expect(describeError(null)).toBe("null");
  });
});

describe("reportError", () => {
  it("redacts secrets before writing to process logs", () => {
    const originalToken = process.env.BOT_TOKEN;
    const token = "123456789:abcdefghijklmnopqrstuvwxyz";
    process.env.BOT_TOKEN = token;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      reportError("test", new Error(`Telegram rejected ${token}`));
      const output = log.mock.calls.flat().join(" ");
      expect(output).not.toContain(token);
      expect(output).toContain("<BOT_TOKEN>");
    } finally {
      log.mockRestore();
      if (originalToken === undefined) delete process.env.BOT_TOKEN;
      else process.env.BOT_TOKEN = originalToken;
    }
  });
});
