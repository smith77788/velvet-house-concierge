import { getRequestHeader, getRequestIP } from "@tanstack/react-start/server";

// Client address for rate limiting behind the hosting proxy (Railway edge).
//
// The *first* X-Forwarded-For entry is whatever the client sent, so keying a
// rate limit on it (h3's getRequestIP({ xForwardedFor: true })) lets anyone
// bypass the limit with a random header per request. Railway's edge sets
// X-Real-IP to the address it saw and appends that address to
// X-Forwarded-For, so those are the values we can trust.

export const MAX_CLIENT_IP_LENGTH = 128;

function bounded(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v && v.length <= MAX_CLIENT_IP_LENGTH ? v : null;
}

export function clientIpFrom(
  realIp: string | null | undefined,
  xForwardedFor: string | null | undefined,
  socketIp?: string,
): string {
  const real = bounded(realIp);
  if (real) return real;
  const hops = (xForwardedFor ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return bounded(hops[hops.length - 1]) ?? bounded(socketIp) ?? "unknown";
}

/** Client IP of the current server-function request (never stored). */
export function requestClientIp(): string {
  return clientIpFrom(
    getRequestHeader("x-real-ip"),
    getRequestHeader("x-forwarded-for"),
    getRequestIP(),
  );
}
