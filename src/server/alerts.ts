import { redact } from "@/bot/status";
import { ownerIds } from "./telegram-auth";
import { escapeHtml } from "./html";

// Error alerts to the owner in Telegram. The site has no external monitoring,
// so a crash on a page or in the bot would otherwise be seen only in Railway
// logs. Each distinct error is sent at most once per 30 minutes and at most
// 10 alerts go out per hour, so a broken page can never flood the chat.
// Disable with ERROR_ALERTS=0.

const SAME_ERROR_MS = 30 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MAX_PER_HOUR = 10;

const lastSent = new Map<string, number>();
let windowStart = 0;
let sentInWindow = 0;

export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const frame = error.stack?.split("\n").find((l) => l.trim().startsWith("at "));
    return `${error.name}: ${error.message}${frame ? `\n${frame.trim()}` : ""}`;
  }
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

/**
 * True when the visitor dropped the connection mid-request: the Mini App was
 * closed or reopened, the signal was lost, or Railway's proxy cut connections
 * during a redeploy. Node reports that as `Error("aborted")` (ECONNRESET) and
 * aborts the request's signal; it is not a server fault, so callers log it
 * quietly instead of alerting the owner.
 */
export function isClientDisconnect(error: unknown, signal?: AbortSignal | null): boolean {
  if (signal?.aborted) return true;
  return (
    error instanceof Error &&
    error.message === "aborted" &&
    (error as { code?: unknown }).code === "ECONNRESET"
  );
}

/** Whether an alert with this text may go out now (and records that it did). */
export function shouldAlert(text: string, now = Date.now()): boolean {
  const key = text.slice(0, 200);
  const prev = lastSent.get(key);
  if (prev !== undefined && now - prev < SAME_ERROR_MS) return false;
  if (now - windowStart >= HOUR_MS) {
    windowStart = now;
    sentInWindow = 0;
  }
  if (sentInWindow >= MAX_PER_HOUR) return false;
  sentInWindow++;
  lastSent.set(key, now);
  if (lastSent.size > 500) lastSent.clear();
  return true;
}

export function resetAlertsForTest(): void {
  lastSent.clear();
  windowStart = 0;
  sentInWindow = 0;
}

/**
 * Log an error and, when possible, tell the admins in Telegram. Never throws
 * and never awaits the network on the caller's path.
 */
export function reportError(where: string, error: unknown): void {
  // Railway logs are an external sink too: never write the raw error before
  // redaction, because database URLs, bot tokens or user contact data can be
  // embedded in an exception message.
  const text = redact(describeError(error));
  console.error(`[${where}]`, text);
  const token = process.env.BOT_TOKEN?.trim();
  const ids = ownerIds();
  if (!token || ids.length === 0 || process.env.ERROR_ALERTS === "0") return;
  const alertText = text.slice(0, 1500);
  if (!shouldAlert(`${where}|${alertText}`)) return;
  const body = `⚠️ <b>Ошибка на сервере</b> (${escapeHtml(where)})\n<code>${escapeHtml(alertText)}</code>`;
  sendToOwners(token, ids, body);
}

/**
 * Where technical alerts go: a separate chat (ALERTS_CHAT_ID, e.g. a private
 * group of the owners) when set, so they don't land between guests' requests
 * in the owners' work chat with the bot; otherwise every owner.
 */
export function alertChatIds(ids: number[]): number[] {
  const own = Number(process.env.ALERTS_CHAT_ID?.trim());
  return Number.isInteger(own) && own !== 0 ? [own] : ids;
}

/** Send an HTML alert to every owner. Never throws, never awaits. */
export function sendToOwners(
  token: string,
  ids: number[],
  body: string,
  opts: { silent?: boolean } = {},
): void {
  for (const chatId of alertChatIds(ids)) {
    // Wrapped so that even a synchronous throw stays inside the promise.
    Promise.resolve()
      .then(() =>
        fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: body,
            parse_mode: "HTML",
            ...(opts.silent ? { disable_notification: true } : {}),
          }),
          signal: AbortSignal.timeout(10_000),
        }),
      )
      .catch(() => {
        /* alerting must never cause another error */
      });
  }
}

let processHandlers = false;

/**
 * Keep the process alive on a stray promise rejection (Node would otherwise
 * exit and take the site and the bot down with it) and report it.
 */
export function registerProcessErrorHandlers(): void {
  if (processHandlers || typeof process === "undefined" || !process.on) return;
  processHandlers = true;
  process.on("unhandledRejection", (reason) => reportError("unhandledRejection", reason));
  // After an uncaught exception the process state is unreliable: report it,
  // give the alert a moment to leave, then exit so Railway restarts cleanly.
  process.on("uncaughtException", (error) => {
    reportError("uncaughtException", error);
    setTimeout(() => process.exit(1), 2_000).unref();
  });
}
