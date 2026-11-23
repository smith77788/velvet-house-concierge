import { GrammyError, HttpError } from "grammy";
import { describe, expect, it } from "vitest";
import { transientRetryDelay } from "./scheduled-posts-run";

const tgError = (code: number, parameters: Record<string, number> = {}) =>
  new GrammyError(
    "call failed",
    { ok: false, error_code: code, description: "x", parameters },
    "sendPhoto",
    {},
  );

describe("scheduled post retries", () => {
  it("waits out a flood limit", () => {
    expect(transientRetryDelay(tgError(429, { retry_after: 40 }))).toBe(45);
  });

  it("retries Telegram outages and network errors", () => {
    expect(transientRetryDelay(tgError(502))).toBe(60);
    expect(transientRetryDelay(new HttpError("net", new Error("reset")))).toBe(60);
  });

  it("gives up at once when retrying cannot help", () => {
    expect(transientRetryDelay(tgError(403))).toBeNull();
    expect(transientRetryDelay(tgError(400))).toBeNull();
    expect(transientRetryDelay(new Error("boom"))).toBeNull();
  });
});
