import crypto from "node:crypto";
import type { TgProfile } from "./crm";

// Website sign-in for clients through the Telegram Login Widget, kept as a
// signed cookie. Inside the Mini App the signed initData is used instead.
// Docs: https://core.telegram.org/widgets/login#checking-authorization

export const SESSION_COOKIE = "vh_client";
export const SESSION_DAYS = 30;
/** Reject oversized cookie values before base64 decoding or HMAC work. */
export const MAX_SESSION_COOKIE_LENGTH = 4_096;

export type LoginWidgetData = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
};

/** Check a Login Widget payload against BOT_TOKEN. Returns the user or null. */
export function verifyLoginWidget(
  data: LoginWidgetData,
  token = process.env.BOT_TOKEN?.trim(),
  maxAgeSeconds = 86400,
  now = Date.now() / 1000,
): TgProfile | null {
  if (
    !token ||
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    typeof data.hash !== "string" ||
    !/^[0-9a-f]{64}$/i.test(data.hash)
  )
    return null;
  if (!Number.isSafeInteger(data.id) || data.id <= 0 || !Number.isSafeInteger(data.auth_date))
    return null;
  if (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds < 0) return null;
  const check = Object.entries(data)
    .filter(([k, v]) => k !== "hash" && v !== undefined && v !== null)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  const secret = crypto.createHash("sha256").update(token).digest();
  const expected = crypto.createHmac("sha256", secret).update(check).digest();
  const given = Buffer.from(/^[0-9a-f]{64}$/i.test(data.hash) ? data.hash : "", "hex");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  if (now - data.auth_date > maxAgeSeconds || now - data.auth_date < -300) return null;
  return {
    id: data.id,
    first_name: data.first_name,
    last_name: data.last_name,
    username: data.username,
  };
}

function sessionKey(token: string): Buffer {
  return crypto.createHmac("sha256", "vh-client-session").update(token).digest();
}

/** "<base64url json>.<base64url hmac>" valid for SESSION_DAYS. */
export function signSession(
  u: TgProfile,
  token = process.env.BOT_TOKEN?.trim(),
  now = Date.now(),
): string | null {
  if (!token || !Number.isSafeInteger(u?.id) || u.id <= 0) return null;
  const body = Buffer.from(
    JSON.stringify({
      id: u.id,
      username: u.username,
      first_name: u.first_name,
      last_name: u.last_name,
      exp: Math.floor(now / 1000) + SESSION_DAYS * 86400,
    }),
  ).toString("base64url");
  const mac = crypto.createHmac("sha256", sessionKey(token)).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function readSession(
  raw: string | undefined,
  token = process.env.BOT_TOKEN?.trim(),
  now = Date.now(),
): TgProfile | null {
  if (!raw || raw.length > MAX_SESSION_COOKIE_LENGTH || !token) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [body, mac] = parts;
  if (!/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(mac)) return null;
  const expected = crypto.createHmac("sha256", sessionKey(token)).update(body).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (
      !p ||
      Array.isArray(p) ||
      typeof p !== "object" ||
      !Number.isSafeInteger(p.id) ||
      p.id <= 0 ||
      !Number.isFinite(p.exp) ||
      p.exp <= now / 1000 ||
      (p.username !== undefined && typeof p.username !== "string") ||
      (p.first_name !== undefined && typeof p.first_name !== "string") ||
      (p.last_name !== undefined && typeof p.last_name !== "string")
    )
      return null;
    return { id: p.id, username: p.username, first_name: p.first_name, last_name: p.last_name };
  } catch {
    return null;
  }
}
