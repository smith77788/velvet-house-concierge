import { redact } from "@/bot/status";
import { readBoundedResponse } from "./bounded-response";
import { escapeHtml } from "./html";
import { ownerIds } from "./telegram-auth";
import { sendToOwners } from "./alerts";

// Crashes in the visitor's browser (the error screen) were invisible: the
// guest saw "something went wrong" and left, nobody knew. The browser now
// reports them here. Anyone can post to this endpoint, so it has its own
// budget, separate from server alerts: at most one summary per hour, with a
// count and one sample. Spam can neither flood the chat nor crowd out real
// server alerts.

export const CLIENT_ERROR_PATH = "/api/client-error";
const SUMMARY_EVERY_MS = 60 * 60 * 1000;
const MAX_BODY_BYTES = 2048;

let windowStart = 0;
let count = 0;
let sample: { message: string; path: string } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Printable, short, single-line text from an untrusted value. */
function clean(value: unknown, max: number): string {
  return typeof value === "string"
    ? value
        .replace(/\p{Cc}+/gu, " ")
        .trim()
        .slice(0, max)
    : "";
}

function flush(): void {
  timer = null;
  const token = process.env.BOT_TOKEN?.trim();
  const ids = ownerIds();
  const n = count;
  const s = sample;
  count = 0;
  sample = null;
  windowStart = Date.now();
  if (!n || !s || !token || ids.length === 0 || process.env.ERROR_ALERTS === "0") return;
  sendToOwners(token, ids, clientErrorText(n, s), { silent: true });
}

/**
 * A technical note, not a guest's message: says where it broke (the admin or
 * the guest side) and that nothing needs answering. Sent without a sound.
 */
export function clientErrorText(n: number, s: { message: string; path: string }): string {
  const where = /^\/admin(\/|$)/.test(s.path) ? "в админке" : "у посетителя на сайте";
  return (
    `🛠 <b>Техническое</b>: сбой экрана ${where}, ${n} раз за час. Отвечать никому не нужно.\n` +
    `Страница: <code>${escapeHtml(s.path)}</code>\n` +
    `Текст из браузера: <code>${escapeHtml(s.message)}</code>`
  );
}

/** Record one client-side crash; the summary goes out on the hourly budget. */
export function noteClientError(message: string, path: string, now = Date.now()): void {
  console.error("[client-error]", path, message);
  count++;
  sample ??= { message, path };
  if (timer) return;
  const wait = Math.max(0, windowStart + SUMMARY_EVERY_MS - now);
  timer = setTimeout(flush, wait);
  timer.unref?.();
}

export async function clientErrorResponse(request: Request): Promise<Response> {
  const done = () => new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return done();
  try {
    const body = await readBoundedResponse(request, MAX_BODY_BYTES);
    if (!body) return done();
    const raw = body.toString("utf8");
    const data = JSON.parse(raw) as { message?: unknown; path?: unknown };
    const message = redact(clean(data.message, 200));
    const path = clean(data.path, 100).split(/[?#]/)[0];
    if (message && /^\/[\w\-./%]*$/.test(path)) noteClientError(message, path);
  } catch {
    /* malformed report: ignore */
  }
  return done();
}

/** Test-only reset of the hourly window. */
export function resetClientErrorsForTest(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  windowStart = 0;
  count = 0;
  sample = null;
}
