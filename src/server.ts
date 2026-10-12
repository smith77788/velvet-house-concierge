import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { serveUpload } from "./server/uploads";
import { startBot } from "./bot";
import { getBotStatus } from "./bot/status";
import { startClientRetention } from "./server/crm";
import { startLeadRetention } from "./server/retention";
import { startReminders } from "./server/reminders";
import { maybeCompress } from "./server/compress";
import { reportError } from "./server/alerts";
import { CRYPTO_IPN_PATH, cryptoIpnResponse } from "./server/crypto-pay";

// Start the Telegram bot alongside the web server (single Railway service).
//
// This runs at module-evaluation time. Because this file is the Nitro
// node-server entry (vite.config.ts → tanstackStart.server.entry = "server"),
// Nitro imports it once at container boot to register the request handler, so
// this side effect executes at process start — not lazily on first request.
// The boot log below confirms that in Railway deploy logs.
//
// No-op when BOT_TOKEN is unset. Guarded so a failure never breaks HTTP serving.
console.log("[boot] server entry evaluated — initializing Telegram bot…");
try {
  startBot();
} catch (e) {
  console.error("[bot] startBot() threw synchronously:", e);
}
// Delete old closed requests (guests' contact details) on a daily schedule.
startLeadRetention();
// Client base: optional erasure of long-inactive clients (admin setting).
try {
  startClientRetention();
} catch (e) {
  console.error("[crm] retention start failed:", e);
}
// Nudge managers about unanswered requests; remind about tomorrow's dates.
startReminders();

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m as { default?: ServerEntry }).default ?? (m as unknown as ServerEntry),
    );
  }
  return serverEntryPromise;
}

// GET /healthz — liveness + Telegram bot diagnostics. The payload comes from
// getBotStatus(), which holds only booleans, timestamps, the public bot
// username and a redacted last error — never BOT_TOKEN or DATABASE_URL.
function healthzResponse(): Response {
  // Self-heal: if the bot was never started in this process (and a token is
  // configured), start it now. startBot() is idempotent and never runs twice.
  if (!getBotStatus().started) {
    try {
      startBot();
    } catch (e) {
      console.error("[bot] startBot() threw from /healthz:", e);
    }
  }
  return new Response(JSON.stringify({ ok: true, web: true, bot: getBotStatus() }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
    },
  });
}

function brandedErrorResponse(): Response {
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isCatastrophicSsrErrorBody(body: string, responseStatus: number): boolean {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return false;
  }

  if (!payload || Array.isArray(payload) || typeof payload !== "object") {
    return false;
  }

  const fields = payload as Record<string, unknown>;
  const expectedKeys = new Set(["message", "status", "unhandled"]);
  if (!Object.keys(fields).every((key) => expectedKeys.has(key))) {
    return false;
  }

  return (
    fields.unhandled === true &&
    fields.message === "HTTPError" &&
    (fields.status === undefined || fields.status === responseStatus)
  );
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isCatastrophicSsrErrorBody(body, response.status)) {
    return response;
  }

  reportError("ssr", consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return brandedErrorResponse();
}

// Baseline security headers for every response. No X-Frame-Options: Telegram
// Web (web.telegram.org) embeds the Mini App in an iframe, so framing is
// restricted with CSP frame-ancestors to the site itself and Telegram instead.
const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "content-security-policy":
    "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org; " +
    "default-src 'self'; " +
    "base-uri 'self'; object-src 'none'; form-action 'self'; " +
    "script-src 'self' 'unsafe-inline' https://telegram.org; " +
    "connect-src 'self' https://api.telegram.org; " +
    "img-src 'self' data: blob: https:; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com data:",
};

function withSecurityHeaders(response: Response): Response {
  let res = response;
  try {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      if (!res.headers.has(k)) res.headers.set(k, v);
    }
  } catch {
    // Immutable headers (e.g. a fetched Response): copy into a new Response.
    res = new Response(response.body, response);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      if (!res.headers.has(k)) res.headers.set(k, v);
    }
  }
  return res;
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    return maybeCompress(request, withSecurityHeaders(await handle(request, env, ctx)));
  },
};

async function handle(request: Request, env: unknown, ctx: unknown): Promise<Response> {
  try {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/uploads/")) {
      return await serveUpload(url.pathname, url.search);
    }
    // Crypto payment provider confirms a paid invoice (signed; see crypto-pay.ts).
    if (url.pathname === CRYPTO_IPN_PATH && request.method === "POST") {
      return await cryptoIpnResponse(request);
    }
    if (url.pathname === "/healthz" && (request.method === "GET" || request.method === "HEAD")) {
      return healthzResponse();
    }
    const handler = await getServerEntry();
    const response = await handler.fetch(request, env, ctx);
    return await normalizeCatastrophicSsrResponse(response);
  } catch (error) {
    reportError("web", error);
    return brandedErrorResponse();
  }
}
