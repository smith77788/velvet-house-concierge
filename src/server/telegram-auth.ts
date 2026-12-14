import crypto from "node:crypto";
import { getCookie } from "@tanstack/react-start/server";
import { readSession, SESSION_COOKIE } from "./client-session";
import { mirrorTokens } from "./mirror-tokens";
import { DEFAULT_STAFF_PERMS, STAFF_PERMS, type StaffPerm } from "@/lib/staff-perms";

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
// Tolerant of how the variable gets typed in Railway: quotes, brackets,
// semicolons or spaces around the ids ("8025267710", [1; 2]) all still parse.
function ownerIds(): number[] {
  return (process.env.ADMIN_IDS || "")
    .split(/[^0-9]+/)
    .map((x) => Number(x))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
}

// Managers invited by an owner. src/server/staff.ts loads them from the
// database into this process-wide list (globalThis, because the server is built
// as more than one bundle and each has its own copy of this module).
// Each manager carries the permissions the owner gave them.
const staffHolder = globalThis as typeof globalThis & {
  __vhcStaffIds?: number[];
  __vhcStaffPerms?: Map<number, StaffPerm[]>;
};

/** Replace the cached managers. A manager missing from perms gets the default set. */
export function setStaffIds(ids: number[], perms?: Map<number, StaffPerm[]>): void {
  staffHolder.__vhcStaffIds = ids;
  staffHolder.__vhcStaffPerms = perms;
}

const staffIds = (): number[] => staffHolder.__vhcStaffIds ?? [];

// Fully blocked guests (src/server/client-ban.ts loads them from the database).
// Kept in memory like the managers so every synchronous sign-in check sees a
// block at once: a blocked guest's Mini App launch data and website session
// stop identifying them anywhere. Staff can never be blocked.
const banHolder = globalThis as typeof globalThis & { __vhcBannedIds?: Set<number> };

/** Replace the cached list of fully blocked guests. */
export function setBannedIds(ids: Iterable<number>): void {
  banHolder.__vhcBannedIds = new Set(ids);
}

/** This person is fully blocked (never true for an owner or a manager). */
export function isBannedId(id?: number | null): boolean {
  if (!id || !banHolder.__vhcBannedIds?.has(id)) return false;
  return !isOwnerId(id) && !staffIds().includes(id);
}

/** Permissions of a user: all for an owner, the granted ones for a manager, none otherwise. */
export function permsOf(id?: number | null): StaffPerm[] {
  if (!id) return [];
  if (isOwnerId(id)) return [...STAFF_PERMS];
  if (!staffIds().includes(id)) return [];
  return staffHolder.__vhcStaffPerms?.get(id) ?? [...DEFAULT_STAFF_PERMS];
}

export function hasPerm(id: number | null | undefined, perm: StaffPerm): boolean {
  return permsOf(id).includes(perm);
}

/** Admins (owners and managers) holding a permission, e.g. who gets new leads. */
export function adminIdsWith(perm: StaffPerm): number[] {
  return adminIds().filter((id) => hasPerm(id, perm));
}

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

  // The main bot signs most launches; an owner-added mirror bot signs its own.
  // Try the main token first, then each active mirror token. A mirror token is
  // a second key that can sign ANY user id, so its signature is trusted less:
  // it may identify a guest, but never an owner or a manager (see below).
  const given = Buffer.from(/^[0-9a-f]+$/i.test(hash) ? hash : "", "hex");
  const signedByOne = (candidate: string): boolean => {
    const secretKey = crypto.createHmac("sha256", "WebAppData").update(candidate).digest();
    const computed = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest();
    return computed.length === given.length && crypto.timingSafeEqual(computed, given);
  };
  const byMain = signedByOne(token);
  if (!byMain && !mirrorTokens().some(signedByOne)) {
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
    // Staff sign in only through the main bot (or the website). Launch data
    // signed by a mirror bot for an owner's or a manager's id is refused, so a
    // mirror token can never open the admin panel or staff-only data.
    if (!byMain && (isOwnerId(user.id) || staffIds().includes(user.id))) {
      return { ok: false, reason: "bad_signature", authDate };
    }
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
  return r.ok && !isBannedId(r.user.id) ? r.user : null;
}

/**
 * The signed launch data (or, without it, the website session) belongs to a
 * fully blocked guest. Lets a form refuse instead of quietly sending the
 * request on as an anonymous one.
 */
export function bannedRequester(initData: string): boolean {
  if (initData) {
    const r = verifyInitDataDetailed(initData);
    return r.ok && isBannedId(r.user.id);
  }
  try {
    return isBannedId(readSession(getCookie(SESSION_COOKIE))?.id);
  } catch {
    return false;
  }
}

export function isAdminUser(user: TgUser | null): boolean {
  if (!user) return false;
  return adminIds().includes(user.id);
}

/**
 * The website signs admins in the same way as clients: the Telegram Login
 * Widget session cookie (signed with SESSION_SECRET, SameSite=Lax). Outside a
 * request (the bot, tests) there is no cookie.
 */
export function sessionUser(): TgUser | null {
  try {
    const user = readSession(getCookie(SESSION_COOKIE));
    return user && !isBannedId(user.id) ? user : null;
  } catch {
    return null;
  }
}

/** Mini App initData when sent, otherwise the website session. */
export function resolveUser(initData: string): TgUser | null {
  if (initData) return verifyInitData(initData);
  return sessionUser();
}

/** Validate initData and require an owner (not a manager). Throws on failure. */
export function requireOwner(initData: string): TgUser {
  const user = requireAdmin(initData);
  if (!isOwnerId(user.id)) throw new Error("FORBIDDEN");
  return user;
}

/** Validate initData and require the user to be an admin. Throws on failure. */
export function requireAdmin(initData: string): TgUser {
  const user = resolveUser(initData);
  if (!user) throw new Error("UNAUTHORIZED");
  if (!isAdminUser(user)) throw new Error("FORBIDDEN");
  return user;
}

/** Require an admin holding at least one of the permissions. Throws on failure. */
export function requirePerm(initData: string, ...perms: StaffPerm[]): TgUser {
  const user = requireAdmin(initData);
  if (!perms.some((p) => hasPerm(user.id, p))) throw new Error("FORBIDDEN");
  return user;
}

export { adminIds, ownerIds };
