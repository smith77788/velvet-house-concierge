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
  it("re-opening a profile the same day is free", async () => {
    expect(await reveals.claimContactReveal(10, profile(1))).toEqual({ ok: true });
    expect(await reveals.claimContactReveal(10, profile(1))).toEqual({ ok: true });
    const [{ n }] = await sql()<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM contact_reveals WHERE tg_user_id = 10`;
    expect(n).toBe(1);
  });

  it("caps members and frees the allowance after a day", async () => {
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
