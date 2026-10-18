import { describe, expect, it, vi } from "vitest";
import { BoundedAsyncQueue, QueueClosedError, QueueFullError, withTimeout } from "./relay-queue";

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

  it("reports queue depth and wait/run latency without retaining job data", async () => {
    const queue = new BoundedAsyncQueue(1, 2, "metrics-test");
    await queue.enqueue(async () => undefined);

    const metrics = queue.metrics;
    expect(metrics.name).toBe("metrics-test");
    expect(metrics.depth).toBe(0);
    expect(metrics.enqueued).toBe(1);
    expect(metrics.completed).toBe(1);
    expect(metrics.waitMs.last).toBeGreaterThanOrEqual(0);
    expect(metrics.runMs.last).toBeGreaterThanOrEqual(0);
  });

  it("stops admission but drains accepted work during graceful close", async () => {
    const queue = new BoundedAsyncQueue(1, 1, "shutdown-test");
    let release!: () => void;
    const active = queue.enqueue(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const pending = queue.enqueue(async () => undefined);
    await Promise.resolve();

    const closing = queue.close({ timeoutMs: 1_000 });
    await expect(queue.enqueue(async () => undefined)).rejects.toBeInstanceOf(QueueClosedError);
    release();
    await Promise.all([active, pending, closing]);

    expect(queue.metrics.closing).toBe(true);
    expect(queue.metrics.completed).toBe(2);
    expect(queue.metrics.depth).toBe(0);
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
