import { afterEach, describe, expect, it, vi } from "vitest";
import { retryDelay, retryInBackground, SendError } from "./send-retry";

describe("retryDelay", () => {
  it("retries network errors, 5xx and 429, not 400/403", () => {
    expect(retryDelay(new Error("ECONNRESET"), 0)).toBe(10_000);
    expect(retryDelay(new SendError("x", 502), 1)).toBe(60_000);
    expect(retryDelay(new SendError("x", 429, 120), 0)).toBe(120_000);
    expect(retryDelay(new SendError("x", 400), 0)).toBeNull();
    expect(retryDelay(new SendError("x", 403), 0)).toBeNull();
    expect(retryDelay(new Error("x"), 4)).toBeNull();
  });
});

describe("retryInBackground", () => {
  afterEach(() => vi.useRealTimers());

  it("retries until the send succeeds", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const send = vi.fn(async () => {
      calls++;
      if (calls < 2) throw new SendError("busy", 503);
    });
    const giveUp = vi.fn();
    retryInBackground(send, new SendError("busy", 503), giveUp);
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(giveUp).not.toHaveBeenCalled();
  });

  it("gives up at once on a final refusal", () => {
    const giveUp = vi.fn();
    retryInBackground(vi.fn(), new SendError("blocked", 403), giveUp);
    expect(giveUp).toHaveBeenCalledOnce();
  });
});
