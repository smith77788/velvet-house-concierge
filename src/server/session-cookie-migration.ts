import {
  LEGACY_SESSION_COOKIE,
  MAX_SESSION_COOKIE_LENGTH,
  SESSION_COOKIE,
  SESSION_DAYS,
} from "./client-session";

// The website session cookie was renamed (LEGACY_SESSION_COOKIE → SESSION_COOKIE).
// A browser that comes back with only the old cookie keeps its sign-in: the
// request is passed on as if it carried the new name, and the response moves
// the value to the new cookie and expires the old one. The value is copied as
// is; its signature is still checked by readSession() wherever it is used.

const VALUE = /^[A-Za-z0-9_.-]+$/;

type Parsed = { name: string; value: string; raw: string };

function parseCookies(header: string): Parsed[] {
  const out: Parsed[] = [];
  for (const raw of header.split(";")) {
    const at = raw.indexOf("=");
    if (at <= 0) continue;
    out.push({ name: raw.slice(0, at).trim(), value: raw.slice(at + 1).trim(), raw: raw.trim() });
  }
  return out;
}

export type SessionCookieMigration = {
  /** The Cookie header to hand on to the app. */
  cookie: string;
  /** Set-Cookie values to add to the response. */
  setCookies: string[];
};

const EXPIRE_LEGACY = `${LEGACY_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

/** null when the Cookie header carries no old session cookie (nothing to do). */
export function planSessionCookieMigration(
  cookieHeader: string | null | undefined,
): SessionCookieMigration | null {
  if (!cookieHeader || !cookieHeader.includes(LEGACY_SESSION_COOKIE)) return null;
  const cookies = parseCookies(cookieHeader);
  const legacy = cookies.find((c) => c.name === LEGACY_SESSION_COOKIE);
  if (!legacy) return null;
  const rest = cookies.filter((c) => c.name !== LEGACY_SESSION_COOKIE);
  const current = rest.find((c) => c.name === SESSION_COOKIE);
  // Already on the new name, or the old value is not a session token: just drop the old one.
  if (
    current ||
    !legacy.value ||
    legacy.value.length > MAX_SESSION_COOKIE_LENGTH ||
    !VALUE.test(legacy.value)
  ) {
    return { cookie: rest.map((c) => c.raw).join("; "), setCookies: [EXPIRE_LEGACY] };
  }
  return {
    cookie: [...rest.map((c) => c.raw), `${SESSION_COOKIE}=${legacy.value}`].join("; "),
    setCookies: [
      `${SESSION_COOKIE}=${legacy.value}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`,
      EXPIRE_LEGACY,
    ],
  };
}

/** The request as the app should see it, plus the cookies to set on the way out. */
export function migrateSessionCookie(request: Request): {
  request: Request;
  setCookies: string[];
} {
  const plan = planSessionCookieMigration(request.headers.get("cookie"));
  if (!plan) return { request, setCookies: [] };
  const headers = new Headers(request.headers);
  if (plan.cookie) headers.set("cookie", plan.cookie);
  else headers.delete("cookie");
  // Rebuilt from its parts, as in request-limit.ts: the Node adapter's own
  // Request class is not one undici accepts as `input`.
  const hasBody = request.body !== null && request.method !== "GET" && request.method !== "HEAD";
  const rebuilt = new Request(request.url, {
    method: request.method,
    headers,
    body: hasBody ? request.body : undefined,
    signal: request.signal,
    ...(hasBody ? { duplex: "half" } : {}),
  } as RequestInit);
  const extra = request as unknown as { ip?: unknown; runtime?: unknown };
  for (const key of ["ip", "runtime"] as const) {
    if (extra[key] !== undefined) Object.defineProperty(rebuilt, key, { value: extra[key] });
  }
  return { request: rebuilt, setCookies: plan.setCookies };
}

/** Append the migration cookies to a response (copying it if its headers are immutable). */
export function withMigratedCookies(response: Response, setCookies: string[]): Response {
  if (!setCookies.length) return response;
  // The app itself set (signed in) or cleared (signed out) the new cookie in
  // this response: that wins over the copied old value.
  const own = response.headers.getSetCookie?.() ?? [];
  if (own.some((c) => c.trimStart().startsWith(`${SESSION_COOKIE}=`)))
    setCookies = setCookies.filter((c) => !c.startsWith(`${SESSION_COOKIE}=`));
  const apply = (headers: Headers) => {
    for (const c of setCookies) headers.append("set-cookie", c);
    // A response that moves someone's sign-in is never stored by a shared cache.
    headers.set("cache-control", "private, no-store");
  };
  try {
    apply(response.headers);
    return response;
  } catch {
    const copy = new Response(response.body, response);
    apply(copy.headers);
    return copy;
  }
}
