// Long-polling restart policy. A deploy on Railway starts the new container
// before the old one is gone, so for a few seconds two processes poll the
// same token and Telegram answers the newcomer with 409 Conflict. grammY then
// stops polling for good — the bot used to stay silent until the next deploy.
// Instead we wait and try again; only a rejected token (401) is final.

const BASE_MS = 3_000;
const MAX_MS = 60_000;

function errorCode(error: unknown): number | undefined {
  const code = (error as { error_code?: unknown } | null)?.error_code;
  return typeof code === "number" ? code : undefined;
}

/** Delay before polling attempt `attempt + 1`, or null when retrying is pointless. */
export function pollingRetryDelay(error: unknown, attempt: number): number | null {
  if (errorCode(error) === 401) return null; // wrong or revoked BOT_TOKEN
  return Math.min(BASE_MS * 2 ** Math.max(0, attempt), MAX_MS);
}

export const isConflict = (error: unknown) => errorCode(error) === 409;

/** Failures closer together than this belong to one outage. */
const OUTAGE_GAP_MS = 10 * 60_000;
/** A redeploy overlap lasts seconds; failing this long is a real problem. */
export const OUTAGE_ALERT_MS = 3 * 60_000;

/**
 * Tracks how long polling has kept failing. A lasting 409 means another
 * process (an old deploy, a preview or a local copy) polls the same token and
 * Telegram splits guests' messages between the two, so the owner must know.
 */
export function pollingOutage() {
  let since: number | null = null;
  let last = 0;
  return {
    /** Record a failure; true once the outage has lasted OUTAGE_ALERT_MS. */
    failed(now = Date.now()): boolean {
      if (since === null || now - last > OUTAGE_GAP_MS) since = now;
      last = now;
      return now - since >= OUTAGE_ALERT_MS;
    },
  };
}
