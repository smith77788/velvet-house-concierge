import crypto from "node:crypto";

// Server-side validation of Telegram Mini App initData.
// Docs: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app

export type TgUser = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
};

function adminIds(): number[] {
  return (process.env.ADMIN_IDS || "")
    .split(/[,\s]+/)
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

export type InitDataFailure = "no_bot_token" | "no_init_data" | "bad_signature" | "expired";

export type InitDataResult =
  | { ok: true; user: TgUser; authDate: number }
  | { ok: false; reason: InitDataFailure; authDate?: number };

/**
 * Verify initData signature against BOT_TOKEN and explain the outcome.
 * Never returns or logs the token, the hash or the raw initData.
 * Rejects data older than maxAgeSeconds (default 24h).
 */
export function verifyInitDataDetailed(initData: string, maxAgeSeconds = 86400): InitDataResult {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) return { ok: false, reason: "no_bot_token" };
  if (!initData || !initData.trim()) return { ok: false, reason: "no_init_data" };
  // Telegram initData is normally only a few KB. Reject oversized input before
  // URL parsing/HMAC work so public server functions cannot be used as a cheap
  // CPU/memory amplifier. The route validators use the same practical limit.
  if (initData.length > 16_384) return { ok: false, reason: "no_init_data" };

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return { ok: false, reason: "no_init_data" };
  params.delete("hash");

  // Every field except `hash` (including the newer `signature`) takes part.
  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");

  const secretKey = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  const computed = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  // constant-time compare
  const a = Buffer.from(computed, "hex");
  const b = Buffer.from(/^[0-9a-f]+$/i.test(hash) ? hash : "", "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "bad_signature" };
  }

  // Telegram always signs auth_date; data without it cannot be dated, so it is
  // treated as expired rather than valid forever.
  const authDate = Number(params.get("auth_date") || 0);
  const ageSeconds = Date.now() / 1000 - authDate;
  // Telegram clients can have a slightly wrong clock, but accepting a payload
  // from far in the future would make it valid for the entire max-age window
  // after it actually arrives. Keep the same public failure reason so callers
  // do not need a new auth error branch.
  if (
    !Number.isInteger(authDate) ||
    authDate <= 0 ||
    ageSeconds > maxAgeSeconds ||
    ageSeconds < -300
  ) {
    return { ok: false, reason: "expired", authDate };
  }

  try {
    const userJson = params.get("user");
    // Signed but without a user (e.g. some launch modes) — nothing to authorize.
    if (!userJson) return { ok: false, reason: "no_init_data", authDate };
    const user = JSON.parse(userJson) as TgUser;
    if (!user || !Number.isInteger(user.id) || user.id <= 0)
      return { ok: false, reason: "no_init_data", authDate };
    return { ok: true, user, authDate };
  } catch {
    return { ok: false, reason: "no_init_data", authDate };
  }
}

/**
 * Verify initData signature against BOT_TOKEN and return the user, or null.
 * Rejects data older than maxAgeSeconds (default 24h).
 */
export function verifyInitData(initData: string, maxAgeSeconds = 86400): TgUser | null {
  const r = verifyInitDataDetailed(initData, maxAgeSeconds);
  return r.ok ? r.user : null;
}

export function isAdminUser(user: TgUser | null): boolean {
  if (!user) return false;
  return adminIds().includes(user.id);
}

/** Validate initData and require the user to be an admin. Throws on failure. */
export function requireAdmin(initData: string): TgUser {
  const user = verifyInitData(initData);
  if (!user) throw new Error("UNAUTHORIZED");
  if (!isAdminUser(user)) throw new Error("FORBIDDEN");
  return user;
}

export { adminIds };
