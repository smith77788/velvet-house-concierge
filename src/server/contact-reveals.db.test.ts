import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Daily allowance for opening profile contacts, against a real Postgres ("<name>_reveals").

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("contact reveal allowance (real DB)", () => {
  let reveals: typeof import("./contact-reveals");
  let sql: typeof import("./db").sql;

  beforeAll(async () => {
    const url = new URL(BASE!);
    const name = `${url.pathname.slice(1) || "postgres"}_reveals`;
    const postgres = (await import("postgres")).default;
    const admin = postgres(BASE!, { max: 1, onnotice: () => {} });
    const [exists] = await admin`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (!exists) await admin.unsafe(`CREATE DATABASE "${name}"`);
    await admin.end();
    url.pathname = `/${name}`;
    process.env.DATABASE_URL = url.toString();
    ({ sql } = await import("./db"));
    await sql()`DROP TABLE IF EXISTS contact_reveals, club_gifts, club_payments CASCADE`;
    reveals = await import("./contact-reveals");
  });

  afterAll(async () => {
    await sql().end();
  });

  const profile = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  const pass = (user: number, kind = "pass") =>
    sql()`
      INSERT INTO club_gifts (code, kind, giver_id, scope, days, status, redeemed_by, link_expires_at)
      VALUES (${`c${user}${kind}`}, ${kind}, 1, 'all', 2, 'redeemed', ${user}, now() + interval '1 day')`;

  it("tells a free pass apart from paid or gifted access", async () => {
    // Make sure the gift tables exist before inserting into them.
    await reveals.accessIsPassOnly(0);
    await pass(10);
    expect(await reveals.accessIsPassOnly(10)).toBe(true);
    await pass(11);
    await sql()`
      INSERT INTO club_payments (tg_user_id, plan, days, stars, charge_id)
      VALUES (11, 'month', 30, 1500, 'ch-11')`;
    expect(await reveals.accessIsPassOnly(11)).toBe(false);
    await pass(12, "gift");
    expect(await reveals.accessIsPassOnly(12)).toBe(false);
    expect(await reveals.accessIsPassOnly(13)).toBe(false);
  });

  it("caps a free pass at a few profiles a day, re-opening is free", async () => {
    for (let i = 1; i <= reveals.PASS_REVEALS_PER_DAY; i++) {
      expect(await reveals.claimContactReveal(10, profile(i))).toEqual({ ok: true });
    }
    expect(await reveals.claimContactReveal(10, profile(99))).toEqual({
      ok: false,
      reason: "pass_limit",
    });
    expect(await reveals.claimContactReveal(10, profile(1))).toEqual({ ok: true });
  });

  it("caps members higher and frees the allowance after a day", async () => {
    for (let i = 1; i <= reveals.MEMBER_REVEALS_PER_DAY; i++) {
      expect((await reveals.claimContactReveal(11, profile(i))).ok).toBe(true);
    }
    expect(await reveals.claimContactReveal(11, profile(500))).toEqual({
      ok: false,
      reason: "limit",
    });
    await sql()`UPDATE contact_reveals SET revealed_at = now() - interval '25 hours' WHERE tg_user_id = 11`;
    expect(await reveals.claimContactReveal(11, profile(500))).toEqual({ ok: true });
  });
});
