import { describe, expect, it } from "vitest";
import { fixedWindowLimiter } from "@/lib/rate-limit";
import { isServerFnPath, serverFnFlood, withPrivateNoStore } from "./server-fn-guard";

const req = (ip: string, method = "POST") =>
  new Request("https://example.test/_serverFn/abc", {
    method,
    headers: { "x-real-ip": ip },
  });

describe("server function flood guard", () => {
  it("recognises server function paths only", () => {
    expect(isServerFnPath("/_serverFn/abc")).toBe(true);
    expect(isServerFnPath("/profiles")).toBe(false);
  });

  it("answers 429 per address once over the window, and recovers", () => {
    const limiter = fixedWindowLimiter({ windowMs: 1000, max: 2, maxKeys: 10 });
    expect(serverFnFlood(req("1.1.1.1"), 0, limiter)).toBeNull();
    expect(serverFnFlood(req("1.1.1.1"), 1, limiter)).toBeNull();
    const blocked = serverFnFlood(req("1.1.1.1"), 2, limiter);
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get("retry-after")).toBe("60");
    // Another address is not affected; the same one is free in the next window.
    expect(serverFnFlood(req("2.2.2.2"), 2, limiter)).toBeNull();
    expect(serverFnFlood(req("1.1.1.1"), 1001, limiter)).toBeNull();
  });

  it("keys on the address the edge saw, not a spoofed first forwarded hop", () => {
    const limiter = fixedWindowLimiter({ windowMs: 1000, max: 1, maxKeys: 10 });
    const spoof = (fake: string) =>
      new Request("https://example.test/_serverFn/abc", {
        method: "POST",
        headers: { "x-forwarded-for": `${fake}, 9.9.9.9` },
      });
    expect(serverFnFlood(spoof("3.3.3.3"), 0, limiter)).toBeNull();
    expect(serverFnFlood(spoof("4.4.4.4"), 0, limiter)?.status).toBe(429);
  });

  it("keeps POST answers out of caches unless a function set its own policy", () => {
    expect(withPrivateNoStore(req("1"), new Response("x")).headers.get("cache-control")).toBe(
      "private, no-store",
    );
    const own = new Response("x", { headers: { "cache-control": "public, max-age=60" } });
    expect(withPrivateNoStore(req("1"), own).headers.get("cache-control")).toBe(
      "public, max-age=60",
    );
    expect(
      withPrivateNoStore(req("1", "GET"), new Response("x")).headers.has("cache-control"),
    ).toBe(false);
  });
});
