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
