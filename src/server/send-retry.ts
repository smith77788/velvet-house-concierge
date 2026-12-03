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
    /** Telegram's own words, e.g. «Forbidden: bot was blocked by the user». */
    readonly description?: string,
  ) {
    super(message);
    this.name = "SendError";
  }
}

/**
 * Map a grammY API error (or any thrown value) to a SendError so the retry
 * policy can tell a 429/5xx from a final 400/403. Network errors stay as is
 * and count as transient.
 */
export function asSendError(error: unknown): unknown {
  const e = error as {
    error_code?: unknown;
    description?: unknown;
    parameters?: { retry_after?: unknown };
  } | null;
  if (e && typeof e === "object" && typeof e.error_code === "number") {
    const retryAfter = e.parameters?.retry_after;
    return new SendError(
      (error as Error).message ?? `Telegram ${e.error_code}`,
      e.error_code,
      typeof retryAfter === "number" ? retryAfter : undefined,
      typeof e.description === "string" ? e.description : undefined,
    );
  }
  return error;
}

/** Background retry delays, ms: ~10 s, 1 min, 5 min, 20 min. */
export const RETRY_DELAYS_MS = [10_000, 60_000, 5 * 60_000, 20 * 60_000];
/** Bound outstanding timers during a prolonged Telegram outage. */
export const MAX_PENDING_RETRIES = 1_000;

let pendingRetries = 0;

type PendingRetry = {
  timer: ReturnType<typeof setTimeout>;
  send: () => Promise<void>;
  onGiveUp: (error: unknown) => void;
};
/** Retries waiting for their timer: they live only in this process. */
const waiting = new Set<PendingRetry>();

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
  const entry: PendingRetry = {
    send,
    onGiveUp,
    timer: setTimeout(() => {
      waiting.delete(entry);
      pendingRetries--;
      // Promise.resolve().then() also captures an accidental synchronous throw
      // from a callback, keeping the "never throws" contract of this helper.
      Promise.resolve()
        .then(send)
        .catch((e) => retryInBackground(send, e, onGiveUp, attempt + 1));
    }, delay),
  };
  waiting.add(entry);
  entry.timer.unref?.();
  return true;
}

/**
 * At shutdown: try every waiting retry once, right now, instead of letting
 * the process exit with them (a redeploy would otherwise drop a new-request
 * card mid-outage without a word). What still fails is given up on, so its
 * owner hears about it. Resolves within `timeoutMs`; never throws.
 */
export async function flushPendingRetries(timeoutMs: number): Promise<number> {
  const due = [...waiting];
  waiting.clear();
  for (const entry of due) clearTimeout(entry.timer);
  pendingRetries = Math.max(0, pendingRetries - due.length);
  if (!due.length) return 0;
  console.log(`[send-retry] shutdown: trying ${due.length} queued delivery(ies) once more`);
  const attempts = due.map((entry) =>
    Promise.resolve()
      .then(entry.send)
      .catch((e) => entry.onGiveUp(e)),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(attempts),
    new Promise((resolve) => (timer = setTimeout(resolve, timeoutMs))),
  ]);
  clearTimeout(timer);
  return due.length;
}

/** Test-only cleanup for fake timers; production code never resets this state. */
export function resetRetryStateForTest(): void {
  for (const entry of waiting) clearTimeout(entry.timer);
  waiting.clear();
  pendingRetries = 0;
}
