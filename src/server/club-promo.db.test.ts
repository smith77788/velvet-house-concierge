import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Promo codes for the closed catalogue against a real Postgres ("<name>_promo").

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("closed catalogue promo codes (real DB)", () => {
  let promo: typeof import("./club-promo");
  let sql: typeof import("./db").sql;

  beforeAll(async () => {
    const url = new URL(BASE!);
    const name = `${url.pathname.slice(1) || "postgres"}_promo`;
    const postgres = (await import("postgres")).default;
    const admin = postgres(BASE!, { max: 1, onnotice: () => {} });
    const [exists] = await admin`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (!exists) await admin.unsafe(`CREATE DATABASE "${name}"`);
    await admin.end();
    url.pathname = `/${name}`;
    process.env.DATABASE_URL = url.toString();
    ({ sql } = await import("./db"));
    await sql()`DROP TABLE IF EXISTS club_promo_codes, club_promo_claims, club_promo_uses CASCADE`;
    promo = await import("./club-promo");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("rejects bad codes and discounts", async () => {
    expect(await promo.createPromo({ code: "a!", pct: 20 })).toBe(false);
    expect(await promo.createPromo({ code: "VIP", pct: 95 })).toBe(false);
    expect(await promo.claimPromo(1, "NOPE")).toEqual({ ok: false, reason: "unknown" });
  });

  it("discounts the next invoice once and counts the use", async () => {
    expect(await promo.createPromo({ code: "vip20", pct: 20, maxUses: 1 })).toBe(true);
    expect(await promo.priceForGuest(1, 1500)).toEqual({ stars: 1500, code: null, pct: 0 });
    expect(await promo.claimPromo(1, "VIP20")).toEqual({ ok: true, pct: 20 });
    expect(await promo.priceForGuest(1, 1500)).toEqual({ stars: 1200, code: "VIP20", pct: 20 });
    await promo.consumePromo(1);
    expect((await promo.priceForGuest(1, 1500)).stars).toBe(1500);
    // The single use is spent: nobody else can activate it.
    expect(await promo.claimPromo(2, "vip20")).toEqual({ ok: false, reason: "exhausted" });
  });

  it("gives each guest a code's discount only once", async () => {
    await promo.createPromo({ code: "WELCOME", pct: 30 });
    expect(await promo.claimPromo(5, "WELCOME")).toEqual({ ok: true, pct: 30 });
    await promo.consumePromo(5);
    // Paid once with it: the same guest can't put it back on for the next month.
    expect(await promo.claimPromo(5, "welcome")).toEqual({ ok: false, reason: "used" });
    expect((await promo.priceForGuest(5, 1000)).stars).toBe(1000);
    // Someone else still can.
    expect(await promo.claimPromo(6, "WELCOME")).toEqual({ ok: true, pct: 30 });
  });

  it("stops working once switched off or expired", async () => {
    await promo.createPromo({ code: "SPRING", pct: 10 });
    await promo.claimPromo(3, "SPRING");
    await promo.disablePromo("spring");
    expect((await promo.priceForGuest(3, 1000)).stars).toBe(1000);
    await promo.createPromo({ code: "OLD", pct: 10, days: 1 });
    await sql()`UPDATE club_promo_codes SET expires_at = now() - interval '1 day' WHERE code = 'OLD'`;
    expect(await promo.claimPromo(4, "OLD")).toEqual({ ok: false, reason: "expired" });
  });
});
