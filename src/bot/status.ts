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
  /** Fixed operational category; at is empty only for an invalid legacy timestamp. */
  lastError: { message: string; at: string } | null;
};

// Kept on globalThis (not a plain module-level const) so that, if the bundler
// ever evaluates this module twice (e.g. once for the Nitro plugin and once for
// the SSR server entry), /healthz still sees the same status as the bot.
const g = globalThis as typeof globalThis & {
  __trumpCurvesBotStatus?: BotStatus;
};
const state: BotStatus = (g.__trumpCurvesBotStatus ??= {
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

const BOT_ERROR = {
  connection: "Ошибка соединения",
  dns: "Ошибка DNS",
  timeout: "Превышен таймаут",
  database: "Ошибка доступности базы данных",
  cancelled: "Операция отменена",
  telegramBadRequest: "Telegram: запрос отклонён (400)",
  telegramUnauthorized: "Telegram: ошибка авторизации (401)",
  telegramForbidden: "Telegram: доступ запрещён (403)",
  telegramConflict: "Telegram: конфликт (409)",
  telegramRate: "Telegram: ограничение частоты (429)",
  telegramService: "Telegram: ошибка сервиса (5xx)",
  unknown: "Неизвестная ошибка",
} as const;

function ownData(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && "value" in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

/** Public and operator status must never serialize arbitrary thrown values. */
function botErrorSummary(error: unknown): string {
  const telegramCode = ownData(error, "error_code");
  switch (telegramCode) {
    case 400:
      return BOT_ERROR.telegramBadRequest;
    case 401:
      return BOT_ERROR.telegramUnauthorized;
    case 403:
      return BOT_ERROR.telegramForbidden;
    case 409:
      return BOT_ERROR.telegramConflict;
    case 429:
      return BOT_ERROR.telegramRate;
  }
  if (
    typeof telegramCode === "number" &&
    Number.isInteger(telegramCode) &&
    telegramCode >= 500 &&
    telegramCode <= 599
  )
    return BOT_ERROR.telegramService;
  switch (ownData(error, "code")) {
    case "ECONNREFUSED":
    case "ECONNRESET":
    case "ENETUNREACH":
    case "EPIPE":
    case "UND_ERR_SOCKET":
      return BOT_ERROR.connection;
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return BOT_ERROR.dns;
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
    case "UND_ERR_HEADERS_TIMEOUT":
    case "UND_ERR_BODY_TIMEOUT":
      return BOT_ERROR.timeout;
    case "08000":
    case "08001":
    case "08003":
    case "08006":
    case "53300":
    case "57P01":
    case "57P02":
    case "57P03":
      return BOT_ERROR.database;
    case "ABORT_ERR":
      return BOT_ERROR.cancelled;
  }
  switch (ownData(error, "name")) {
    case "TimeoutError":
      return BOT_ERROR.timeout;
    case "AbortError":
      return BOT_ERROR.cancelled;
    case "HttpError":
      return BOT_ERROR.connection;
    default:
      return BOT_ERROR.unknown;
  }
}

/** A bot error time must round-trip as the canonical ISO timestamp. */
export function botErrorTimestamp(value: unknown): string | null {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
    ? value
    : null;
}

/** Also project an older leader's status or a pre-update global snapshot. */
function safeLastError(value: unknown): BotStatus["lastError"] {
  if (value == null) return null;
  const message = ownData(value, "message");
  const at = ownData(value, "at");
  return {
    message:
      Object.values(BOT_ERROR).find((label) => label === message) ??
      BOT_ERROR.unknown,
    at: botErrorTimestamp(at) ?? "",
  };
}

export function recordBotError(error: unknown): void {
  state.lastError = {
    message: botErrorSummary(error),
    at: new Date().toISOString(),
  };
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
    if (key === "lastError") {
      if (key in next) state.lastError = safeLastError(ownData(next, key));
    } else if (key in next) {
      (state as Record<string, unknown>)[key] = next[key];
    }
  }
}

/** A copy of the current status (safe to serialize to clients). */
export function getBotStatus(): BotStatus {
  return {
    ...state,
    enabled: !!process.env.BOT_TOKEN,
    dbAvailable: !!process.env.DATABASE_URL,
    lastError: safeLastError(state.lastError),
  };
}
