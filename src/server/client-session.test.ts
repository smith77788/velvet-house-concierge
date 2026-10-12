import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  MAX_SESSION_COOKIE_LENGTH,
  readSession,
  signSession,
  verifyLoginWidget,
} from "./client-session";

const TOKEN = "123:abc";

function signed(data: Record<string, string | number>) {
  const check = Object.entries(data)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  const secret = crypto.createHash("sha256").update(TOKEN).digest();
  return { ...data, hash: crypto.createHmac("sha256", secret).update(check).digest("hex") };
}

describe("client session", () => {
  const now = 1_800_000_000;
  it("accepts a genuine Login Widget payload and rejects a forged or stale one", () => {
    const data = signed({ id: 42, first_name: "Анна", username: "anna", auth_date: now - 10 });
    expect(verifyLoginWidget(data as never, TOKEN, 86400, now)?.id).toBe(42);
    expect(verifyLoginWidget({ ...data, id: 43 } as never, TOKEN, 86400, now)).toBeNull();
    expect(verifyLoginWidget(data as never, TOKEN, 86400, now + 2 * 86400)).toBeNull();
    const future = signed({ id: 42, first_name: "Анна", auth_date: now + 301 });
    expect(verifyLoginWidget(future as never, TOKEN, 86400, now)).toBeNull();
  });

  it("signs a cookie that cannot be altered and expires", () => {
    const t = signSession({ id: 42, username: "anna" }, TOKEN, now * 1000)!;
    expect(readSession(t, TOKEN, now * 1000)?.id).toBe(42);
    const [body, mac] = t.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), id: 1 }),
    ).toString("base64url");
    expect(readSession(`${forged}.${mac}`, TOKEN, now * 1000)).toBeNull();
    expect(readSession(t, TOKEN, (now + 31 * 86400) * 1000)).toBeNull();
    expect(readSession(t, "other:token", now * 1000)).toBeNull();
  });

  it("rejects oversized cookie values before decoding them", () => {
    expect(readSession("x".repeat(MAX_SESSION_COOKIE_LENGTH + 1), TOKEN, now * 1000)).toBeNull();
  });

  it("rejects cookie smuggling and malformed widget payloads", () => {
    const t = signSession({ id: 42 }, TOKEN, now * 1000)!;
    expect(readSession(`${t}.extra`, TOKEN, now * 1000)).toBeNull();
    expect(readSession(t.replace(".", ".%"), TOKEN, now * 1000)).toBeNull();
    expect(
      verifyLoginWidget({ id: 42, auth_date: now, hash: "short" } as never, TOKEN, 86400, now),
    ).toBeNull();
    expect(
      verifyLoginWidget({ id: 42, auth_date: now, hash: "0".repeat(64) } as never, TOKEN, -1, now),
    ).toBeNull();
  });
});
