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

/**
 * Verify initData signature against BOT_TOKEN and return the user, or null.
 * Rejects data older than maxAgeSeconds (default 24h).
 */
export function verifyInitData(initData: string, maxAgeSeconds = 86400): TgUser | null {
  const token = process.env.BOT_TOKEN;
  if (!token || !initData) return null;

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");

  const secretKey = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  const computed = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  // constant-time compare
  const a = Buffer.from(computed, "hex");
  const b = Buffer.from(hash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const authDate = Number(params.get("auth_date") || 0);
  if (authDate && Date.now() / 1000 - authDate > maxAgeSeconds) return null;

  try {
    const userJson = params.get("user");
    if (!userJson) return null;
    return JSON.parse(userJson) as TgUser;
  } catch {
    return null;
  }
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
