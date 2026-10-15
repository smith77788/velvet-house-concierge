import { describe, expect, it, vi } from "vitest";
import { BoundedAsyncQueue, QueueFullError, withTimeout } from "./relay-queue";

describe("bounded relay queue", () => {
  it("limits concurrent work and drains queued jobs", async () => {
    const queue = new BoundedAsyncQueue(1, 2);
    let release!: () => void;
    const first = queue.enqueue(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const second = queue.enqueue(async () => undefined);
    const third = queue.enqueue(async () => undefined);

    expect(queue.size).toBe(3);
    await Promise.resolve();
    release();
    await Promise.all([first, second, third]);
    expect(queue.size).toBe(0);
  });

  it("rejects new work when the pending capacity is full", async () => {
    const queue = new BoundedAsyncQueue(1, 1);
    let release!: () => void;
    const active = queue.enqueue(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const pending = queue.enqueue(async () => undefined);

    await expect(queue.enqueue(async () => undefined)).rejects.toBeInstanceOf(QueueFullError);
    await Promise.resolve();
    release();
    await Promise.all([active, pending]);
  });

  it("bounds slow Telegram calls", async () => {
    vi.useFakeTimers();
    const pending = withTimeout(new Promise<void>(() => undefined), 100, "telegram call");
    const assertion = expect(pending).rejects.toThrow("telegram call timed out");
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
    vi.useRealTimers();
  });
});
