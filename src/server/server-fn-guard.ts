import { fixedWindowLimiter } from "@/lib/rate-limit";
import { clientIpFrom } from "./client-ip";

// One flood guard in front of every server function (/_serverFn/…). Each
// function that writes or notifies has its own, tighter limit; this one stops
// a single address from hammering the cheap-looking public reads (catalogue,
// smart search, concierge parsing) or the admin endpoints until the database
// or the process gives in. The ceiling is far above what a person, or a whole
// office behind one address, ever makes: the Mini App fires a few calls per
// screen.

export const SERVER_FN_PREFIX = "/_serverFn/";
export const SERVER_FN_WINDOW_MS = 60_000;
export const SERVER_FN_MAX_PER_WINDOW = 600;

const allow = fixedWindowLimiter({
  windowMs: SERVER_FN_WINDOW_MS,
  max: SERVER_FN_MAX_PER_WINDOW,
  maxKeys: 20_000,
});

export function isServerFnPath(pathname: string): boolean {
  return pathname.startsWith(SERVER_FN_PREFIX);
}

/** A 429 when this address is over the limit, otherwise null. */
export function serverFnFlood(
  request: Request,
  now = Date.now(),
  limiter: (key: string, now?: number) => boolean = allow,
): Response | null {
  const ip = clientIpFrom(request.headers.get("x-real-ip"), request.headers.get("x-forwarded-for"));
  if (limiter(ip, now)) return null;
  return new Response(JSON.stringify({ error: "too_many_requests" }), {
    status: 429,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": String(Math.ceil(SERVER_FN_WINDOW_MS / 1000)),
    },
  });
}

/**
 * Answers to POST server functions carry personal or admin data (requests,
 * chats, the client base). Unless a function chose its own caching, keep them
 * out of every cache: the browser's, a shared proxy's, the hosting edge's.
 */
export function withPrivateNoStore(request: Request, response: Response): Response {
  if (request.method !== "POST" || response.headers.has("cache-control")) return response;
  try {
    response.headers.set("cache-control", "private, no-store");
    return response;
  } catch {
    const copy = new Response(response.body, response);
    copy.headers.set("cache-control", "private, no-store");
    return copy;
  }
}
