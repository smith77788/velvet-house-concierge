// Retrying deliveries to the managers. A new request or a payment that only
// reached the database is a lost sale if nobody sees it, so a message Telegram
// could not take right now (network error, 5xx, 429 flood limit) is tried
// again in the background. Refusals that will not change (400 bad markup,
// 403 bot blocked) are not retried.

export class SendError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "SendError";
  }
}

/** Background retry delays, ms: ~10 s, 1 min, 5 min, 20 min. */
export const RETRY_DELAYS_MS = [10_000, 60_000, 5 * 60_000, 20 * 60_000];
/** Bound outstanding timers during a prolonged Telegram outage. */
export const MAX_PENDING_RETRIES = 1_000;

let pendingRetries = 0;

export function isTransient(error: unknown): boolean {
  if (!(error instanceof SendError) || error.status === undefined) return true; // network
  return error.status === 429 || error.status >= 500;
}

/** Delay before retry number `attempt` (0-based), or null to give up. */
export function retryDelay(error: unknown, attempt: number): number | null {
  if (!isTransient(error) || attempt >= RETRY_DELAYS_MS.length) return null;
  const base = RETRY_DELAYS_MS[attempt];
  const hinted = error instanceof SendError && error.retryAfterSec ? error.retryAfterSec * 1000 : 0;
  return Math.max(base, hinted);
}

/**
 * Keep calling `send` in the background until it succeeds or the error is
 * final. `onGiveUp` gets the last error. Never throws. Returns whether a
 * retry was scheduled (false: the error is final or the queue is full).
 */
export function retryInBackground(
  send: () => Promise<void>,
  firstError: unknown,
  onGiveUp: (error: unknown) => void,
  attempt = 0,
): boolean {
  const delay = retryDelay(firstError, attempt);
  if (delay === null) {
    onGiveUp(firstError);
    return false;
  }
  if (pendingRetries >= MAX_PENDING_RETRIES) {
    onGiveUp(new Error("background retry queue is full"));
    return false;
  }
  pendingRetries++;
  const t = setTimeout(() => {
    pendingRetries--;
    // Promise.resolve().then() also captures an accidental synchronous throw
    // from a callback, keeping the "never throws" contract of this helper.
    Promise.resolve()
      .then(send)
      .catch((e) => retryInBackground(send, e, onGiveUp, attempt + 1));
  }, delay);
  t.unref?.();
  return true;
}

/** Test-only cleanup for fake timers; production code never resets this state. */
export function resetRetryStateForTest(): void {
  pendingRetries = 0;
}
