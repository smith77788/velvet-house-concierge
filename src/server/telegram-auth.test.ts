import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createInitDataReplayGuard, isAdminUser, verifyInitDataDetailed } from "./telegram-auth";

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
  });

  it("accepts correctly signed data", () => {
    const r = verifyInitDataDetailed(sign({ auth_date: now(), user }));
    expect(r).toMatchObject({ ok: true, user: { id: 42 } });
  });

  it("rejects data signed with another token", () => {
    const r = verifyInitDataDetailed(sign({ auth_date: now(), user }, "999:other"));
    expect(r).toMatchObject({ ok: false, reason: "bad_signature" });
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
