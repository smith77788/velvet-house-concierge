/**
 * Small in-process work queue for Telegram relay side effects.
 *
 * The incoming message is persisted before a task is enqueued, so dropping a
 * task during a local overload never drops the conversation: managers can
 * still recover it from /inbox. The queue only protects the bot process from
 * unbounded fan-out and keeps Telegram calls from competing with updates.
 */

export class QueueFullError extends Error {
  constructor() {
    super("relay queue is full");
    this.name = "QueueFullError";
  }
}

export class QueueClosedError extends Error {
  constructor() {
    super("relay queue is closed");
    this.name = "QueueClosedError";
  }
}

export type QueueMetrics = {
  name: string;
  active: number;
  pending: number;
  depth: number;
  capacity: number;
  closing: boolean;
  enqueued: number;
  completed: number;
  failed: number;
  rejected: number;
  dropped: number;
  waitMs: { last: number; average: number; p95: number };
  runMs: { last: number; average: number; p95: number };
};

type Job = {
  run: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  enqueuedAt: number;
};

type CloseOptions = { timeoutMs?: number };

export class BoundedAsyncQueue {
  private readonly pending: Job[] = [];
  private active = 0;
  private closing = false;
  private closePromise: Promise<void> | null = null;
  private closeResolve: (() => void) | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly waitSamples: number[] = [];
  private readonly runSamples: number[] = [];
  private enqueued = 0;
  private completed = 0;
  private failed = 0;
  private rejected = 0;
  private dropped = 0;
  private lastWaitMs = 0;
  private lastRunMs = 0;

  constructor(
    private readonly concurrency: number,
    private readonly maxPending: number,
    private readonly name = "relay",
  ) {
    if (concurrency < 1 || maxPending < 1) throw new Error("invalid relay queue limits");
  }

  get size(): number {
    return this.pending.length + this.active;
  }

  get metrics(): QueueMetrics {
    return {
      name: this.name,
      active: this.active,
      pending: this.pending.length,
      depth: this.size,
      capacity: this.concurrency + this.maxPending,
      closing: this.closing,
      enqueued: this.enqueued,
      completed: this.completed,
      failed: this.failed,
      rejected: this.rejected,
      dropped: this.dropped,
      waitMs: {
        last: this.lastWaitMs,
        average: average(this.waitSamples),
        p95: percentile(this.waitSamples, 0.95),
      },
      runMs: {
        last: this.lastRunMs,
        average: average(this.runSamples),
        p95: percentile(this.runSamples, 0.95),
      },
    };
  }

  enqueue<T>(run: () => Promise<T>): Promise<T> {
    if (this.closing) {
      this.rejected++;
      return Promise.reject(new QueueClosedError());
    }
    if (this.pending.length >= this.maxPending) {
      this.rejected++;
      return Promise.reject(new QueueFullError());
    }
    this.enqueued++;
    return new Promise<T>((resolve, reject) => {
      this.pending.push({
        run: async () => run(),
        resolve: (value) => resolve(value as T),
        reject,
        enqueuedAt: Date.now(),
      });
      this.drain();
    });
  }

  /** Stop accepting work and drain already accepted jobs up to the deadline. */
  close({ timeoutMs = 8_000 }: CloseOptions = {}): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    this.closePromise = new Promise<void>((resolve) => {
      this.closeResolve = resolve;
      this.closeTimer = setTimeout(() => {
        const dropped = this.pending.splice(0);
        this.dropped += dropped.length;
        dropped.forEach((job) => job.reject(new QueueClosedError()));
        // Do not wait forever for an in-flight Telegram call. The process
        // shutdown deadline is the final safety boundary; active work is
        // allowed to finish naturally if the host has not exited yet.
        const resolve = this.closeResolve;
        this.closeResolve = null;
        resolve?.();
      }, timeoutMs);
      this.closeTimer.unref?.();
      this.settleClose();
    });
    return this.closePromise;
  }

  private drain(): void {
    while (this.active < this.concurrency && this.pending.length > 0) {
      const job = this.pending.shift()!;
      const startedAt = Date.now();
      this.recordSample(this.waitSamples, startedAt - job.enqueuedAt);
      this.lastWaitMs = startedAt - job.enqueuedAt;
      this.active++;
      Promise.resolve()
        .then(job.run)
        .then(
          (value) => {
            this.completed++;
            this.finishJob(startedAt);
            job.resolve(value);
          },
          (error) => {
            this.failed++;
            this.finishJob(startedAt);
            job.reject(error);
          },
        );
    }
  }

  private recordSample(samples: number[], value: number): void {
    samples.push(value);
    if (samples.length > 128) samples.shift();
  }

  private finishJob(startedAt: number): void {
    const elapsed = Date.now() - startedAt;
    this.recordSample(this.runSamples, elapsed);
    this.lastRunMs = elapsed;
    this.active--;
    this.drain();
    this.settleClose();
  }

  private settleClose(): void {
    if (!this.closing || this.size !== 0 || !this.closeResolve) return;
    if (this.closeTimer) clearTimeout(this.closeTimer);
    const resolve = this.closeResolve;
    this.closeResolve = null;
    resolve();
  }
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function percentile(values: number[], ratio: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)] ?? 0;
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
  onTimeout?: (error: Error) => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`${label} timed out after ${timeoutMs}ms`);
      onTimeout?.(error);
      reject(error);
    }, timeoutMs);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
