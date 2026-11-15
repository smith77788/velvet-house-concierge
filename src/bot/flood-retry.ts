import type { Transformer } from "grammy";

// Telegram's flood control answers 429 "Too Many Requests: retry after N".
// Nothing was sent in that case, so sending again after N seconds is safe and
// can't duplicate a message. Before, such a reply to a guest was simply lost
// (and the "something went wrong" note is skipped for 429 on purpose).
//
// Only short waits are retried: a long ban (minutes) is better reported to the
// caller at once, which may have its own background retry (send-retry.ts).
// getUpdates is left alone: the polling loop has its own backoff.

export const FLOOD_MAX_RETRIES = 3;
export const FLOOD_MAX_WAIT_SEC = 30;

/** Only what we use: grammY's signal type differs from the DOM one. */
type Abortable = Pick<AbortSignal, "aborted" | "addEventListener" | "removeEventListener">;

const sleep = (ms: number, signal?: Abortable) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });

export function floodRetry(
  maxRetries = FLOOD_MAX_RETRIES,
  maxWaitSec = FLOOD_MAX_WAIT_SEC,
  wait: (ms: number, signal?: Abortable) => Promise<void> = sleep,
): Transformer {
  return async (prev, method, payload, signal) => {
    for (let attempt = 0; ; attempt++) {
      const res = await prev(method, payload, signal);
      if (res.ok || res.error_code !== 429 || method === "getUpdates") return res;
      const after = res.parameters?.retry_after ?? 1;
      if (attempt >= maxRetries || after > maxWaitSec || signal?.aborted) return res;
      console.warn(`[bot] 429 on ${method}, retrying in ${after}s (attempt ${attempt + 1})`);
      // A little jitter so many chats waiting on one limit don't retry in lockstep.
      await wait(after * 1000 + Math.floor(Math.random() * 250), signal as Abortable | undefined);
    }
  };
}
