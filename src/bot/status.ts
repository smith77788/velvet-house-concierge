// In-memory runtime status of the Telegram bot, for remote diagnostics
// (GET /healthz and the admin /status command). Contains NO secrets: never put
// BOT_TOKEN, DATABASE_URL or any other credential in here.

export type BotStatus = {
  /** BOT_TOKEN is set. */
  enabled: boolean;
  /** startBot() ran past its guards and created the bot. */
  started: boolean;
  /** grammY onStart fired — getUpdates long polling is live. */
  polling: boolean;
  /**
   * Telegram answers 409: another process polls this token. During a Railway
   * rollout that is the previous deployment, which keeps serving guests until
   * this one is healthy, so readiness must not wait for polling here.
   */
  conflict: boolean;
  /**
   * How many times Telegram answered 409 since this process started, and when
   * last. A few during a rollout are normal; more later mean a second process
   * (an old deployment, a second replica, a local copy) polls this token and
   * answers part of the guests with its own code and settings.
   */
  conflicts: number;
  lastConflictAt: string | null;
  /** Bot username reported by Telegram (without "@"). */
  username: string | null;
  /** ISO timestamp of when startBot() created the bot. */
  startedAt: string | null;
  /** ISO timestamp of when long polling actually began. */
  pollingSince: string | null;
  /** DATABASE_URL is set (profiles are persisted). */
  dbAvailable: boolean;
  /** Last startup/runtime error seen by the bot, if any. */
  lastError: { message: string; at: string } | null;
};

// Kept on globalThis (not a plain module-level const) so that, if the bundler
// ever evaluates this module twice (e.g. once for the Nitro plugin and once for
// the SSR server entry), /healthz still sees the same status as the bot.
const g = globalThis as typeof globalThis & { __velvetHouseBotStatus?: BotStatus };
const state: BotStatus = (g.__velvetHouseBotStatus ??= {
  enabled: false,
  started: false,
  polling: false,
  conflict: false,
  conflicts: 0,
  lastConflictAt: null,
  username: null,
  startedAt: null,
  pollingSince: null,
  dbAvailable: false,
  lastError: null,
});

const SECRET_KEYS = ["BOT_TOKEN", "DATABASE_URL"] as const;

/** Strip any secret env values that might appear inside an error message. */
export function redact(message: string): string {
  let out = message;
  for (const key of SECRET_KEYS) {
    const value = process.env[key];
    if (value && value.length >= 6) out = out.split(value).join(`<${key}>`);
  }
  // Telegram file/API URLs embed the token as /bot<token>/ — mask generically too.
  out = out.replace(/bot\d{5,}:[A-Za-z0-9_-]{20,}/g, "bot<BOT_TOKEN>");
  return out.length > 500 ? `${out.slice(0, 500)}…` : out;
}

export function markStatus(patch: Partial<Omit<BotStatus, "lastError">>): void {
  Object.assign(state, patch);
}

/** Telegram refused getUpdates with 409: someone else polls this token. */
export function recordConflict(at = new Date()): void {
  state.conflicts = (state.conflicts ?? 0) + 1;
  state.lastConflictAt = at.toISOString();
}

export function recordBotError(error: unknown): void {
  const raw =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === "string"
        ? error
        : (() => {
            try {
              return JSON.stringify(error);
            } catch {
              return String(error);
            }
          })();
  state.lastError = { message: redact(raw), at: new Date().toISOString() };
}

/**
 * In a "web" server process (see src/server/cluster-ipc.ts) the bot runs in
 * the leader process: take over the leader's last reported status, so share
 * links, /readyz and the health panel see the real bot.
 */
export function adoptBotStatus(snapshot: unknown): void {
  if (!snapshot || typeof snapshot !== "object") return;
  const next = snapshot as Partial<BotStatus>;
  for (const key of Object.keys(state) as Array<keyof BotStatus>) {
    if (key in next) (state as Record<string, unknown>)[key] = next[key];
  }
}

/** A copy of the current status (safe to serialize to clients). */
export function getBotStatus(): BotStatus {
  return {
    ...state,
    enabled: !!process.env.BOT_TOKEN,
    dbAvailable: !!process.env.DATABASE_URL,
    lastError: state.lastError ? { ...state.lastError } : null,
  };
}
