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

type Job = {
  run: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
};

export class BoundedAsyncQueue {
  private readonly pending: Job[] = [];
  private active = 0;

  constructor(
    private readonly concurrency: number,
    private readonly maxPending: number,
  ) {
    if (concurrency < 1 || maxPending < 1) throw new Error("invalid relay queue limits");
  }

  get size(): number {
    return this.pending.length + this.active;
  }

  enqueue<T>(run: () => Promise<T>): Promise<T> {
    if (this.pending.length >= this.maxPending) return Promise.reject(new QueueFullError());
    return new Promise<T>((resolve, reject) => {
      this.pending.push({
        run: async () => run(),
        resolve: (value) => resolve(value as T),
        reject,
      });
      this.drain();
    });
  }

  private drain(): void {
    while (this.active < this.concurrency && this.pending.length > 0) {
      const job = this.pending.shift()!;
      this.active++;
      Promise.resolve()
        .then(job.run)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.active--;
          this.drain();
        });
    }
  }
}

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
