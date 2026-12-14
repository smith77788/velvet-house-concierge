import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createInitDataReplayGuard,
  isAdminUser,
  requireAdmin,
  setStaffIds,
  verifyInitDataDetailed,
} from "./telegram-auth";
import { setMirrorTokens } from "./mirror-tokens";

const TOKEN = "123456:TEST-token";

function sign(fields: Record<string, string>, token = TOKEN): string {
  const dataCheckString = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  const hash = crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

const now = () => String(Math.floor(Date.now() / 1000));
const user = JSON.stringify({ id: 42, first_name: "Ann" });

describe("verifyInitDataDetailed", () => {
  beforeEach(() => {
    process.env.BOT_TOKEN = TOKEN;
  });
  afterEach(() => {
    delete process.env.BOT_TOKEN;
    delete process.env.ADMIN_IDS;
    setMirrorTokens([]);
  });

  it("accepts correctly signed data", () => {
    const r = verifyInitDataDetailed(sign({ auth_date: now(), user }));
    expect(r).toMatchObject({ ok: true, user: { id: 42 } });
  });

  it("never signs an owner or a manager in with a mirror bot's signature", () => {
    const MIRROR = "987654:MIRROR-token";
    setMirrorTokens([MIRROR]);
    process.env.ADMIN_IDS = "5";
    setStaffIds([6]);
    try {
      for (const id of [5, 6]) {
        const forged = sign(
          { auth_date: now(), user: JSON.stringify({ id, first_name: "X" }) },
          MIRROR,
        );
        expect(verifyInitDataDetailed(forged)).toMatchObject({
          ok: false,
          reason: "bad_signature",
        });
        expect(() => requireAdmin(forged)).toThrow("UNAUTHORIZED");
        // The main bot's signature for the same staff member still works.
        const real = sign({ auth_date: now(), user: JSON.stringify({ id, first_name: "X" }) });
        expect(requireAdmin(real).id).toBe(id);
      }
    } finally {
      setStaffIds([]);
    }
  });

  it("rejects data signed with another token", () => {
    const r = verifyInitDataDetailed(sign({ auth_date: now(), user }, "999:other"));
    expect(r).toMatchObject({ ok: false, reason: "bad_signature" });
  });

  it("accepts data signed by an active mirror bot's token", () => {
    const MIRROR = "987654:MIRROR-token";
    // Not a mirror yet → rejected, as the main bot is the only signer.
    expect(verifyInitDataDetailed(sign({ auth_date: now(), user }, MIRROR))).toMatchObject({
      ok: false,
      reason: "bad_signature",
    });
    // Once the mirror is active and cached, its launches authorize too.
    setMirrorTokens([MIRROR]);
    expect(verifyInitDataDetailed(sign({ auth_date: now(), user }, MIRROR))).toMatchObject({
      ok: true,
      user: { id: 42 },
    });
    // The main bot's own data still authorizes with a mirror in the cache.
    expect(verifyInitDataDetailed(sign({ auth_date: now(), user }))).toMatchObject({
      ok: true,
      user: { id: 42 },
    });
  });

  it("rejects tampered data", () => {
    const signed = sign({ auth_date: now(), user });
    const tampered = signed.replace("42", "43");
    expect(verifyInitDataDetailed(tampered)).toMatchObject({ ok: false, reason: "bad_signature" });
  });

  it("rejects expired data", () => {
    const old = String(Math.floor(Date.now() / 1000) - 2 * 86400);
    expect(verifyInitDataDetailed(sign({ auth_date: old, user }))).toMatchObject({
      ok: false,
      reason: "expired",
    });
  });

  it("rejects payloads with a clock far in the future", () => {
    const future = String(Math.floor(Date.now() / 1000) + 301);
    expect(verifyInitDataDetailed(sign({ auth_date: future, user }))).toMatchObject({
      ok: false,
      reason: "expired",
    });
  });

  it("rejects signed payloads with an invalid user id", () => {
    const invalidUser = JSON.stringify({ id: 0, first_name: "Ann" });
    expect(verifyInitDataDetailed(sign({ auth_date: now(), user: invalidUser }))).toMatchObject({
      ok: false,
      reason: "no_init_data",
    });
  });

  it("rejects signed data without auth_date", () => {
    expect(verifyInitDataDetailed(sign({ user }))).toMatchObject({ ok: false, reason: "expired" });
  });

  it("rejects oversized signed input before parsing it", () => {
    expect(verifyInitDataDetailed("x=" + "a".repeat(16_384))).toMatchObject({
      ok: false,
      reason: "no_init_data",
    });
  });

  it("rejects malformed signatures and malformed user fields", () => {
    expect(verifyInitDataDetailed("auth_date=1&user=%7B%22id%22%3A1%7D&hash=short")).toMatchObject({
      ok: false,
      reason: "no_init_data",
    });
    const invalidUser = JSON.stringify({ id: 42, username: 7 });
    expect(verifyInitDataDetailed(sign({ auth_date: now(), user: invalidUser }))).toMatchObject({
      ok: false,
      reason: "no_init_data",
    });
  });

  it("can consume a verified initData only once for one-shot operations", () => {
    const guard = createInitDataReplayGuard();
    const initData = sign({ auth_date: now(), user });
    expect(verifyInitDataDetailed(initData, 86400, guard).ok).toBe(true);
    expect(
      verifyInitDataDetailed(initData.split("&").reverse().join("&"), 86400, guard),
    ).toMatchObject({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("explains a missing token or payload", () => {
    expect(verifyInitDataDetailed("")).toMatchObject({ reason: "no_init_data" });
    delete process.env.BOT_TOKEN;
    expect(verifyInitDataDetailed("a=b")).toMatchObject({ reason: "no_bot_token" });
  });

  it("treats only listed ids as admins", () => {
    expect(isAdminUser({ id: 42 })).toBe(false);
    process.env.ADMIN_IDS = "7, 42";
    expect(isAdminUser({ id: 42 })).toBe(true);
    expect(isAdminUser({ id: 8 })).toBe(false);
  });

  it("reads ADMIN_IDS however it was typed in Railway", () => {
    process.env.ADMIN_IDS = '"8025267710"';
    expect(isAdminUser({ id: 8025267710 })).toBe(true);
    process.env.ADMIN_IDS = "[7; 8025267710]";
    expect(isAdminUser({ id: 7 })).toBe(true);
    expect(isAdminUser({ id: 8025267710 })).toBe(true);
    expect(isAdminUser({ id: 8 })).toBe(false);
  });
});

describe("fully blocked guests", () => {
  beforeEach(() => {
    process.env.BOT_TOKEN = TOKEN;
  });
  afterEach(async () => {
    const { setBannedIds } = await import("./telegram-auth");
    setBannedIds([]);
    delete process.env.BOT_TOKEN;
    delete process.env.ADMIN_IDS;
  });

  it("stops signing a blocked guest in, and tells forms who it is", async () => {
    const { setBannedIds, verifyInitData, bannedRequester, isBannedId } =
      await import("./telegram-auth");
    const signed = sign({ auth_date: now(), user });
    expect(verifyInitData(signed)?.id).toBe(42);
    expect(bannedRequester(signed)).toBe(false);
    setBannedIds([42]);
    expect(isBannedId(42)).toBe(true);
    expect(verifyInitData(signed)).toBeNull();
    expect(bannedRequester(signed)).toBe(true);
    // A forged launch data never counts as anyone, blocked or not.
    expect(bannedRequester(sign({ auth_date: now(), user }, "999:other"))).toBe(false);
  });

  it("never blocks an owner", async () => {
    const { setBannedIds, verifyInitData, isBannedId } = await import("./telegram-auth");
    process.env.ADMIN_IDS = "42";
    setBannedIds([42]);
    expect(isBannedId(42)).toBe(false);
    expect(verifyInitData(sign({ auth_date: now(), user }))?.id).toBe(42);
  });
});
