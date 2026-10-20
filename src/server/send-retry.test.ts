import { afterEach, describe, expect, it, vi } from "vitest";
import {
  asSendError,
  flushPendingRetries,
  MAX_PENDING_RETRIES,
  resetRetryStateForTest,
  retryDelay,
  retryInBackground,
  SendError,
} from "./send-retry";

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
  afterEach(() => {
    vi.clearAllTimers();
    resetRetryStateForTest();
    vi.useRealTimers();
  });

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

  it("tries queued deliveries once at shutdown and gives up on what still fails", async () => {
    const delivered = vi.fn(async () => {});
    const stillDown = vi.fn(async () => {
      throw new SendError("busy", 503);
    });
    const giveUpA = vi.fn();
    const giveUpB = vi.fn();
    retryInBackground(delivered, new SendError("busy", 503), giveUpA);
    retryInBackground(stillDown, new SendError("busy", 503), giveUpB);
    expect(await flushPendingRetries(1_000)).toBe(2);
    expect(delivered).toHaveBeenCalledTimes(1);
    expect(giveUpA).not.toHaveBeenCalled();
    expect(giveUpB).toHaveBeenCalledTimes(1);
    // Nothing left waiting: a second flush and the old timers do nothing.
    expect(await flushPendingRetries(1_000)).toBe(0);
  });

  it("turns a synchronous callback throw into a background retry", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const send = vi.fn(() => {
      calls++;
      if (calls === 1) throw new Error("socket setup failed");
      return Promise.resolve();
    });
    const giveUp = vi.fn();

    retryInBackground(send, new SendError("busy", 503), giveUp);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(send).toHaveBeenCalledOnce();
    expect(giveUp).not.toHaveBeenCalled();
  });

  it("gives up at once on a final refusal", () => {
    const giveUp = vi.fn();
    retryInBackground(vi.fn(), new SendError("blocked", 403), giveUp);
    expect(giveUp).toHaveBeenCalledOnce();
  });

  it("bounds queued retries during an outage", () => {
    vi.useFakeTimers();
    const giveUp = vi.fn();
    const send = vi.fn(async () => undefined);

    for (let i = 0; i <= MAX_PENDING_RETRIES; i++) {
      retryInBackground(send, new SendError("busy", 503), giveUp);
    }

    expect(send).not.toHaveBeenCalled();
    expect(giveUp).toHaveBeenCalledOnce();
    expect(giveUp.mock.calls[0]?.[0]).toEqual(new Error("background retry queue is full"));
  });
});

describe("asSendError", () => {
  it("keeps Telegram's status and retry_after so 403 is final and 429 waits", () => {
    const blocked = asSendError(Object.assign(new Error("Forbidden"), { error_code: 403 }));
    expect(retryDelay(blocked, 0)).toBeNull();
    const flood = asSendError(
      Object.assign(new Error("Too Many Requests"), {
        error_code: 429,
        parameters: { retry_after: 120 },
      }),
    );
    expect(retryDelay(flood, 0)).toBe(120_000);
  });

  it("leaves network errors transient", () => {
    const net = new Error("socket hang up");
    expect(asSendError(net)).toBe(net);
    expect(retryDelay(net, 0)).not.toBeNull();
  });
});
