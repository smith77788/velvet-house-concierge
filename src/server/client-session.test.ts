import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  isSessionRevoked,
  MAX_SESSION_COOKIE_LENGTH,
  noteSessionsRevoked,
  readSession,
  setRevokedSessions,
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

describe("ending all website sessions", () => {
  const nowMs = 1_800_000_000_000;
  const legacy = (id: number, exp: number) => {
    // A cookie signed before sessions carried their issue time.
    const body = Buffer.from(JSON.stringify({ id, exp })).toString("base64url");
    const key = crypto.createHmac("sha256", "vh-client-session").update(TOKEN).digest();
    return `${body}.${crypto.createHmac("sha256", key).update(body).digest("base64url")}`;
  };

  it("rejects cookies signed up to the cut-off and keeps a fresh one", () => {
    setRevokedSessions([]);
    const old = signSession({ id: 77 }, TOKEN, nowMs - 60_000)!;
    const other = signSession({ id: 78 }, TOKEN, nowMs - 60_000)!;
    expect(readSession(old, TOKEN, nowMs)?.id).toBe(77);
    noteSessionsRevoked(77, nowMs);
    expect(readSession(old, TOKEN, nowMs)).toBeNull();
    expect(readSession(other, TOKEN, nowMs)?.id).toBe(78);
    const fresh = signSession({ id: 77 }, TOKEN, nowMs + 1)!;
    expect(readSession(fresh, TOKEN, nowMs + 5)?.id).toBe(77);
    expect(isSessionRevoked(77, nowMs + 1)).toBe(false);
  });

  it("dates a legacy cookie from its expiry and never moves a cut-off back", () => {
    setRevokedSessions([]);
    const exp = Math.floor(nowMs / 1000) + 29 * 86400; // issued a day ago
    const cookie = legacy(90, exp);
    expect(readSession(cookie, TOKEN, nowMs)?.id).toBe(90);
    noteSessionsRevoked(90, nowMs);
    noteSessionsRevoked(90, nowMs - 10 * 86400_000);
    expect(readSession(cookie, TOKEN, nowMs)).toBeNull();
    setRevokedSessions([]);
  });
});
