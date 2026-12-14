import { describe, expect, it } from "vitest";
import { LEGACY_SESSION_COOKIE, SESSION_COOKIE, readSession, signSession } from "./client-session";
import {
  migrateSessionCookie,
  planSessionCookieMigration,
  withMigratedCookies,
} from "./session-cookie-migration";

const TOKEN = "123:abc";

describe("session cookie rename", () => {
  it("uses a brand-neutral name and remembers the old one", () => {
    expect(SESSION_COOKIE).toBe("tc_client");
    expect(LEGACY_SESSION_COOKIE).toBe("vh_client");
  });

  it("does nothing without the old cookie", () => {
    expect(planSessionCookieMigration(null)).toBeNull();
    expect(planSessionCookieMigration("vh_locale=ru; tc_client=a.b")).toBeNull();
    const req = new Request("https://x.test/", { headers: { cookie: "a=1" } });
    const out = migrateSessionCookie(req);
    expect(out.request).toBe(req);
    expect(out.setCookies).toEqual([]);
  });

  it("keeps a signed-in client signed in under the new name", () => {
    const token = signSession({ id: 42, first_name: "Анна" }, TOKEN)!;
    const plan = planSessionCookieMigration(`vh_locale=ru; vh_client=${token}`)!;
    expect(plan.cookie).toBe(`vh_locale=ru; tc_client=${token}`);
    expect(plan.setCookies[0]).toMatch(
      new RegExp(`^tc_client=${token.replace(".", "\\.")}; Path=/;`),
    );
    expect(plan.setCookies[0]).toContain("HttpOnly");
    expect(plan.setCookies[1]).toMatch(/^vh_client=; Path=\/; Max-Age=0/);
    // The moved value is still the same signed session.
    const moved = /tc_client=([^;]+)/.exec(plan.cookie)![1];
    expect(readSession(moved, TOKEN)?.id).toBe(42);
  });

  it("prefers an existing new cookie and only clears the old one", () => {
    const plan = planSessionCookieMigration("tc_client=new.mac; vh_client=old.mac")!;
    expect(plan.cookie).toBe("tc_client=new.mac");
    expect(plan.setCookies).toHaveLength(1);
    expect(plan.setCookies[0]).toMatch(/^vh_client=;/);
  });

  it("does not copy a malformed or oversized old value", () => {
    for (const bad of ["vh_client=", "vh_client=a b<script>", `vh_client=${"a".repeat(5000)}`]) {
      const plan = planSessionCookieMigration(bad)!;
      expect(plan.cookie).not.toContain("tc_client");
      expect(plan.setCookies.every((c) => c.startsWith("vh_client="))).toBe(true);
    }
  });

  it("rewrites the request and keeps its method and body", async () => {
    const req = new Request("https://x.test/_serverFn/x", {
      method: "POST",
      headers: { cookie: "vh_client=a.b", "content-type": "application/json" },
      body: JSON.stringify({ ok: 1 }),
    });
    const out = migrateSessionCookie(req);
    expect(out.request.headers.get("cookie")).toBe("tc_client=a.b");
    expect(out.request.method).toBe("POST");
    expect(await out.request.json()).toEqual({ ok: 1 });
  });

  it("adds the cookies to the response and keeps a fresh sign-in or sign-out", () => {
    const plan = planSessionCookieMigration("vh_client=a.b")!;
    const plain = withMigratedCookies(new Response("ok"), plan.setCookies);
    expect(plain.headers.getSetCookie()).toEqual(plan.setCookies);
    expect(plain.headers.get("cache-control")).toBe("private, no-store");

    const loggedOut = new Response("ok", { headers: { "set-cookie": "tc_client=; Max-Age=0" } });
    const res = withMigratedCookies(loggedOut, plan.setCookies);
    const cookies = res.headers.getSetCookie();
    expect(cookies[0]).toBe("tc_client=; Max-Age=0");
    expect(cookies.filter((c) => c.startsWith("tc_client="))).toHaveLength(1);
    expect(cookies.some((c) => c.startsWith("vh_client=;"))).toBe(true);

    expect(withMigratedCookies(new Response("ok"), [])).toBeInstanceOf(Response);
  });
});
