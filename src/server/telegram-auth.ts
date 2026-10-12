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

/** Owners: the Telegram ids in ADMIN_IDS. They alone change settings, money and data. */
function ownerIds(): number[] {
  return (process.env.ADMIN_IDS || "")
    .split(/[,\s]+/)
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

// Managers invited by an owner. src/server/staff.ts loads them from the
// database into this process-wide list (globalThis, because the server is built
// as more than one bundle and each has its own copy of this module).
const staffHolder = globalThis as typeof globalThis & { __vhcStaffIds?: number[] };

export function setStaffIds(ids: number[]): void {
  staffHolder.__vhcStaffIds = ids;
}

const staffIds = (): number[] => staffHolder.__vhcStaffIds ?? [];

/** Everyone who works the leads: owners and their managers. */
function adminIds(): number[] {
  return [...new Set([...ownerIds(), ...staffIds()])];
}

export function isOwnerId(id?: number | null): boolean {
  return !!id && ownerIds().includes(id);
}

export type InitDataFailure = "no_bot_token" | "no_init_data" | "bad_signature" | "expired";

export type InitDataResult =
  | { ok: true; user: TgUser; authDate: number }
  | { ok: false; reason: InitDataFailure; authDate?: number };

export type InitDataReplayGuard = {
  /** Return true once for a signed payload key, and false on replay. */
  consume: (key: string, expiresAt: number) => boolean;
};

/**
 * Small bounded in-process replay guard for one-shot operations. Verification
 * itself stays reusable because a Mini App legitimately sends the same signed
 * initData with multiple requests; callers should pass this guard only to an
 * operation that must be single-use.
 */
export function createInitDataReplayGuard(maxEntries = 2048): InitDataReplayGuard {
  const seen = new Map<string, number>();
  return {
    consume(initData, expiresAt) {
      const now = Date.now() / 1000;
      for (const [key, until] of seen) if (until <= now) seen.delete(key);
      if (seen.has(initData)) return false;
      seen.set(initData, Math.min(expiresAt, now + 86400));
      while (seen.size > Math.max(1, Math.floor(maxEntries)))
        seen.delete(seen.keys().next().value!);
      return true;
    },
  };
}

/**
 * Verify initData signature against BOT_TOKEN and explain the outcome.
 * Never returns or logs the token, the hash or the raw initData.
 * Rejects data older than maxAgeSeconds (default 24h).
 */
export function verifyInitDataDetailed(
  initData: string,
  maxAgeSeconds = 86400,
  replayGuard?: InitDataReplayGuard,
): InitDataResult {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) return { ok: false, reason: "no_bot_token" };
  if (typeof initData !== "string" || !initData.trim())
    return { ok: false, reason: "no_init_data" };
  if (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds < 0) return { ok: false, reason: "expired" };
  // Telegram initData is normally only a few KB. Reject oversized input before
  // URL parsing/HMAC work so public server functions cannot be used as a cheap
  // CPU/memory amplifier. The route validators use the same practical limit.
  if (initData.length > 16_384) return { ok: false, reason: "no_init_data" };

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(initData);
  } catch {
    return { ok: false, reason: "no_init_data" };
  }
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return { ok: false, reason: "no_init_data" };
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
    if (
      !user ||
      Array.isArray(user) ||
      typeof user !== "object" ||
      !Number.isSafeInteger(user.id) ||
      user.id <= 0 ||
      (user.first_name !== undefined && typeof user.first_name !== "string") ||
      (user.last_name !== undefined && typeof user.last_name !== "string") ||
      (user.username !== undefined && typeof user.username !== "string") ||
      (user.language_code !== undefined && typeof user.language_code !== "string")
    )
      return { ok: false, reason: "no_init_data", authDate };
    // Key on Telegram's signed hash, not the raw query string. Equivalent
    // parameter ordering/escaping must not create a replayable second key.
    if (replayGuard && !replayGuard.consume(hash, authDate + maxAgeSeconds)) {
      return { ok: false, reason: "bad_signature", authDate };
    }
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

/** Validate initData and require an owner (not a manager). Throws on failure. */
export function requireOwner(initData: string): TgUser {
  const user = requireAdmin(initData);
  if (!isOwnerId(user.id)) throw new Error("FORBIDDEN");
  return user;
}

/** Validate initData and require the user to be an admin. Throws on failure. */
export function requireAdmin(initData: string): TgUser {
  const user = verifyInitData(initData);
  if (!user) throw new Error("UNAUTHORIZED");
  if (!isAdminUser(user)) throw new Error("FORBIDDEN");
  return user;
}

export { adminIds, ownerIds };
