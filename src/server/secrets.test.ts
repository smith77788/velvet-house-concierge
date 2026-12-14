import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ dbAvailable: () => false, sql: () => null }));

const { readSession, signSession } = await import("./client-session");
const { decryptMirrorToken } = await import("./mirror");
const { encryptBackup } = await import("./backup-crypto");

const BOT = "123456:BOT-token";
const user = { id: 42, first_name: "Ann" };

afterEach(() => {
  delete process.env.BOT_TOKEN;
  delete process.env.SESSION_SECRET;
  delete process.env.DATA_KEY;
});

describe("separate secrets with a safe migration", () => {
  it("signs sessions with SESSION_SECRET once set, and still accepts BOT_TOKEN cookies", () => {
    process.env.BOT_TOKEN = BOT;
    const old = signSession(user)!; // issued before SESSION_SECRET existed
    process.env.SESSION_SECRET = "a-long-separate-session-secret";
    const fresh = signSession(user)!;
    expect(fresh).not.toBe(old);
    expect(readSession(old)?.id).toBe(42);
    expect(readSession(fresh)?.id).toBe(42);
    // A fresh cookie is not signed with the bot token.
    expect(readSession(fresh, BOT)).toBeNull();
    expect(readSession(fresh, "a-long-separate-session-secret")?.id).toBe(42);
  });

  it("a leaked bot token cannot forge a session once SESSION_SECRET is the only key", () => {
    process.env.SESSION_SECRET = "a-long-separate-session-secret";
    const forged = signSession(user, BOT)!;
    expect(readSession(forged)).toBeNull();
  });

  it("decrypts mirror tokens stored under BOT_TOKEN and marks them for re-encryption", () => {
    process.env.BOT_TOKEN = BOT;
    const legacy = encryptBackup(Buffer.from("777:mirror", "utf8"), BOT).toString("base64");
    expect(decryptMirrorToken(legacy)).toEqual({ token: "777:mirror", stale: false });
    process.env.DATA_KEY = "a-separate-data-key";
    expect(decryptMirrorToken(legacy)).toEqual({ token: "777:mirror", stale: true });
    const current = encryptBackup(Buffer.from("777:mirror", "utf8"), "a-separate-data-key");
    expect(decryptMirrorToken(current.toString("base64"))).toEqual({
      token: "777:mirror",
      stale: false,
    });
  });

  it("has no built-in key: without any secret nothing decrypts", () => {
    const legacy = encryptBackup(Buffer.from("777:mirror", "utf8"), "velvet-mirror-fallback-key");
    expect(decryptMirrorToken(legacy.toString("base64"))).toBeNull();
  });
});
