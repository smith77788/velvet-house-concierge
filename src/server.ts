import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { AsyncLocalStorage } from "node:async_hooks";
import { contentSecurityPolicy, CSP_DEV_FALLBACK, CSP_NONCE_STORE, randomNonce } from "./lib/csp";
import { serveUpload } from "./server/uploads";
import { STORY_PATH, serveStoryCard } from "./server/story-card";
import { serveShareCard } from "./server/share-card";
import { CLIENT_ERROR_PATH, clientErrorResponse } from "./server/client-errors";
import { startBot } from "./bot";
import { getBotStatus } from "./bot/status";
import { startClientRetention } from "./server/crm";
import { startLeadRetention } from "./server/retention";
import { startReminders } from "./server/reminders";
import { maybeCompress } from "./server/compress";
import { isClientDisconnect, reportError } from "./server/alerts";
import { CRYPTO_IPN_PATH, cryptoIpnResponse } from "./server/crypto-pay";
import { probeDatabase } from "./server/db";
import { startGeographySync } from "./server/geography";
import { startBanSync } from "./server/client-ban";
import { startCrmAutomation } from "./server/crm-automation";
import { startMarketingJobs } from "./server/marketing/module";
import { startPassJobs } from "./server/pass";
import { bodyOverflowed, limitRequestBody, tooLarge } from "./server/request-limit";
import { startStaffSync } from "./server/staff";
import { startSessionRevokeSync } from "./server/session-revoke";
import { startMirrorTokenSync } from "./server/mirror-tokens";
import { startMirrors } from "./bot/mirror-run";
import { isServerFnPath, serverFnFlood, withPrivateNoStore } from "./server/server-fn-guard";
import { runsBackgroundWork } from "./server/cluster-ipc";
import { startComplianceGate } from "./server/compliance-gate";
import { canonicalRedirect } from "./server/canonical-host";
import { migrateSessionCookie, withMigratedCookies } from "./server/session-cookie-migration";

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
// Managers and their rights: the panel needs them even when the bot is off
// (no BOT_TOKEN); idempotent with the bot's own start. Every server process
// keeps its own copy, so this and the cities run in all of them.
try {
  startStaffSync();
} catch (e) {
  console.error("[staff] sync start failed:", e);
}
// Fully blocked guests: every process signs them out of the app and the site.
try {
  void startBanSync();
} catch (e) {
  console.error("[ban] sync start failed:", e);
}
// Website sign-ins ended with «Завершить все сеансы»: every process honours them.
try {
  void startSessionRevokeSync();
} catch (e) {
  console.error("[sessions] sync start failed:", e);
}
// Mirror bots' tokens: every process caches them so the Mini App can authorize
// initData signed by an owner-added mirror bot (verifyInitDataDetailed), not
// only the leader that actually polls those bots. Mirror signatures never sign
// staff in.
try {
  startMirrorTokenSync();
} catch (e) {
  console.error("[mirror] token sync start failed:", e);
}
// Countries and cities the owner added in the admin panel (bot, sitemap, pages).
startGeographySync();
// The jobs below run once per deployment: in the single process, or in the
// leader of a multi-process server (scripts/cluster.mjs), never in each one.
if (runsBackgroundWork()) {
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
  // Durable SLA/escalation jobs run in their own worker and never sit in the
  // Telegram update/relay path.
  startCrmAutomation();
  // Marketing module: hourly source/attribution sync (only when switched on)
  // and retention of its own tables.
  startMarketingJobs();
  // «Премьера»: open resources whose set time has come.
  startPassJobs();
  // 18+/consent gate: hide profiles whose records expired and pull their
  // channel posts (the database already hides cleared/revoked ones at once).
  try {
    startComplianceGate();
  } catch (e) {
    console.error("[compliance] gate start failed:", e);
  }
  // Guests' mirror bots: one long-polling instance per active mirror token,
  // running this same escort service as a resilient alternate entrance. Leader
  // only (one poller per token); isolated so a bad mirror never affects us.
  try {
    startMirrors();
  } catch (e) {
    console.error("[mirror] runner start failed:", e);
  }
}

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

/** Dependency readiness is separate from process liveness for safe rollouts. */
async function readyzResponse(): Promise<Response> {
  const bot = getBotStatus();
  const database = await probeDatabase();
  // A 409 means the previous deployment still polls: the bot is served, and
  // it hands over only once this instance passes this check. Requiring our own
  // polling here would deadlock every rollout.
  const botReady = !bot.enabled || bot.polling || bot.conflict;
  const ok = database.ok && botReady;
  return new Response(
    JSON.stringify({
      ok,
      checks: {
        database: { ok: database.ok, latencyMs: database.latencyMs },
        bot: { ok: botReady, enabled: bot.enabled, polling: bot.polling, conflict: bot.conflict },
      },
    }),
    {
      status: ok ? 200 : 503,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-robots-tag": "noindex",
      },
    },
  );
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
async function normalizeCatastrophicSsrResponse(
  response: Response,
  signal?: AbortSignal,
): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isCatastrophicSsrErrorBody(body, response.status)) {
    return response;
  }

  const captured = consumeLastCapturedError();
  // A render cut short because the visitor left is not a server fault.
  if (isClientDisconnect(captured, signal)) {
    console.warn("[ssr] client disconnected mid-render");
    return brandedErrorResponse();
  }
  reportError("ssr", captured ?? new Error(`h3 swallowed SSR error: ${body}`));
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
};

// Per-request CSP nonce (see src/lib/csp.ts). Production only: Vite's dev
// server injects inline scripts without a nonce.
const PRODUCTION = process.env.NODE_ENV === "production";
const nonceStore = new AsyncLocalStorage<string>();
if (PRODUCTION) {
  (globalThis as { [CSP_NONCE_STORE]?: AsyncLocalStorage<string> })[CSP_NONCE_STORE] = nonceStore;
}

/**
 * HTML rendered in this request carries `nonce` on every inline script, so
 * the policy allows exactly that nonce. Other responses (JSON, images, the
 * static error page) get the same policy with no inline script allowed.
 */
function cspHeaderFor(response: Response, nonce: string | undefined): string {
  if (!PRODUCTION) return CSP_DEV_FALLBACK;
  const html = (response.headers.get("content-type") ?? "").includes("text/html");
  return contentSecurityPolicy(html ? nonce : undefined);
}

function withSecurityHeaders(response: Response, nonce?: string): Response {
  const headers: Record<string, string> = {
    ...SECURITY_HEADERS,
    "content-security-policy": cspHeaderFor(response, nonce),
  };
  let res = response;
  try {
    for (const [k, v] of Object.entries(headers)) {
      if (!res.headers.has(k)) res.headers.set(k, v);
    }
  } catch {
    // Immutable headers (e.g. a fetched Response): copy into a new Response.
    res = new Response(response.body, response);
    for (const [k, v] of Object.entries(headers)) {
      if (!res.headers.has(k)) res.headers.set(k, v);
    }
  }
  return res;
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const nonce = PRODUCTION ? randomNonce() : undefined;
    const response = nonce
      ? await nonceStore.run(nonce, () => handle(request, env, ctx))
      : await handle(request, env, ctx);
    return maybeCompress(request, withSecurityHeaders(response, nonce));
  },
};

async function handle(request: Request, env: unknown, ctx: unknown): Promise<Response> {
  try {
    const url = new URL(request.url);
    // www.<domain> ↔ <domain>: one address for guests and search engines.
    const toMain = canonicalRedirect(request);
    if (toMain) return toMain;
    // Browsers and Telegram's link fetcher ask for /favicon.ico on their own.
    // There is no such file, so each request rendered the whole 404 page
    // (~35 KB) across the ocean; send them to the real icon instead.
    if (url.pathname === "/favicon.ico") {
      return new Response(null, {
        status: 301,
        headers: { location: "/brand/favicon-64.png", "cache-control": "public, max-age=86400" },
      });
    }
    if (url.pathname.startsWith("/uploads/")) {
      return await serveUpload(url.pathname, url.search, request.headers.get("if-none-match"));
    }
    // Inline-card pictures (JPEG, the only format Telegram takes there).
    if (url.pathname.startsWith("/share/") && request.method === "GET") {
      return await serveShareCard(url.pathname, url.search);
    }
    // A model's profile as a story picture (WebApp.shareToStory in /studio).
    if (STORY_PATH.test(url.pathname) && request.method === "GET") {
      return await serveStoryCard(url.pathname);
    }
    // Crypto payment provider confirms a paid invoice (signed; see crypto-pay.ts).
    if (url.pathname === CRYPTO_IPN_PATH && request.method === "POST") {
      return await cryptoIpnResponse(request);
    }
    if (url.pathname === CLIENT_ERROR_PATH && request.method === "POST") {
      return await clientErrorResponse(request);
    }
    if (url.pathname === "/healthz" && (request.method === "GET" || request.method === "HEAD")) {
      return healthzResponse();
    }
    if (url.pathname === "/readyz" && (request.method === "GET" || request.method === "HEAD")) {
      return await readyzResponse();
    }
    const serverFn = isServerFnPath(url.pathname);
    // One address flooding the server functions gets a 429 before any work.
    if (serverFn) {
      const flood = serverFnFlood(request);
      if (flood) return flood;
    }
    // A sign-in cookie under its old name moves to the new one without signing out.
    const migrated = migrateSessionCookie(request);
    // Server functions read the whole body before any validator runs.
    const limited = limitRequestBody(migrated.request);
    if (limited instanceof Response) return limited;
    const handler = await getServerEntry();
    const response = await handler.fetch(limited, env, ctx);
    // A chunked body cut off mid-stream is the client's fault, not an outage.
    if (bodyOverflowed(limited)) return tooLarge();
    const normalized = await normalizeCatastrophicSsrResponse(response, request.signal);
    const out = serverFn ? withPrivateNoStore(request, normalized) : normalized;
    return withMigratedCookies(out, migrated.setCookies);
  } catch (error) {
    if (isClientDisconnect(error, request.signal)) {
      console.warn("[web] client disconnected mid-request");
      return brandedErrorResponse();
    }
    reportError("web", error);
    return brandedErrorResponse();
  }
}
