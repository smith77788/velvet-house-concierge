// One address for the site. When SITE_URL names the main domain, a visit to
// its twin (www.<domain> ↔ <domain>) is sent there with a 301, so search
// engines count one site and a guest never sees two copies. Only the twin is
// redirected: the Railway address (*.up.railway.app) keeps working as is, so
// the bot and the admin never break while the new domain's DNS settles.

/** Host of SITE_URL in ASCII (punycode) form, lowercase; "" when unset/invalid. */
export function canonicalHost(raw = process.env.SITE_URL || process.env.PUBLIC_URL): string {
  const v = raw?.trim();
  if (!v) return "";
  try {
    return new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** The www/apex twin of a host: "www.a.b" ↔ "a.b". */
export function twinHost(host: string): string {
  return host.startsWith("www.") ? host.slice(4) : `www.${host}`;
}

/** Host the visitor typed, from the proxy headers (Railway sets x-forwarded-host). */
export function requestHost(request: Request): string {
  const first = (v: string | null) => v?.split(",")[0]?.trim() || undefined;
  const raw =
    first(request.headers.get("x-forwarded-host")) ??
    request.headers.get("host") ??
    new URL(request.url).host;
  try {
    return new URL(`https://${raw}`).hostname.toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

// Machine endpoints answer on any host: health checks, payment callbacks and
// server functions (a POST cannot follow a 301 safely).
const PASS_THROUGH = /^\/(healthz|readyz|_serverFn\/|api\/)/;

/** 301 to the main domain for a page opened on its twin; null otherwise. */
export function canonicalRedirect(request: Request, main = canonicalHost()): Response | null {
  if (!main || (request.method !== "GET" && request.method !== "HEAD")) return null;
  const url = new URL(request.url);
  if (PASS_THROUGH.test(url.pathname)) return null;
  if (requestHost(request) !== twinHost(main)) return null;
  return new Response(null, {
    status: 301,
    headers: {
      location: `https://${main}${url.pathname}${url.search}`,
      "cache-control": "public, max-age=3600",
    },
  });
}
