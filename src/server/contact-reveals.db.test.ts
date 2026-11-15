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
    await sql()`DROP TABLE IF EXISTS contact_reveals, contact_reveal_alerts, club_gifts, club_payments CASCADE`;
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
      // Spread out, so the burst guard below stays out of the way.
      await sql()`UPDATE contact_reveals SET revealed_at = revealed_at - interval '1 hour'
        WHERE tg_user_id = 11 AND profile_id = ${profile(i)}`;
    }
    expect(await reveals.claimContactReveal(11, profile(500))).toEqual({
      ok: false,
      reason: "limit",
    });
    await sql()`UPDATE contact_reveals SET revealed_at = now() - interval '25 hours' WHERE tg_user_id = 11`;
    expect(await reveals.claimContactReveal(11, profile(500))).toEqual({ ok: true });
  });

  it("pauses a burst of new profiles, alerts managers once, and lets re-opens through", async () => {
    for (let i = 1; i <= reveals.BURST_COUNT; i++) {
      expect((await reveals.claimContactReveal(12, profile(i))).ok).toBe(true);
    }
    const slow = await reveals.claimContactReveal(12, profile(900));
    expect(slow).toEqual({ ok: false, reason: "slow" });
    expect(await reveals.claimContactReveal(12, profile(1))).toEqual({ ok: true });

    const alert = await reveals.claimRevealAlert(12, slow);
    expect(alert?.kind).toBe("slow");
    expect(alert?.picture).toMatchObject({ hour: 10, day: 10, week: 10, requests: 0 });
    expect(await reveals.claimRevealAlert(12, slow)).toBeNull();
    const text = reveals.revealAlertText({ id: 12, username: "x<y" }, "slow", alert!.picture, (s) =>
      s.replace(/</g, "&lt;"),
    );
    expect(text).toContain("@x&lt;y");
    expect(text).toContain("Заявок от него не было");
    expect(text).toContain("/ban 12");

    await sql()`UPDATE contact_reveals SET revealed_at = now() - interval '11 minutes' WHERE tg_user_id = 12`;
    expect(await reveals.claimContactReveal(12, profile(900))).toEqual({ ok: true });
    expect(await reveals.claimRevealAlert(12, { ok: true })).toBeNull();
  });

  it("flags a week of heavy opening that stays under the daily cap", async () => {
    await sql()`INSERT INTO contact_reveals (tg_user_id, profile_id, revealed_at)
      SELECT 13, ('00000000-0000-4000-9000-' || lpad(g::text, 12, '0'))::uuid,
        now() - make_interval(hours => g)
      FROM generate_series(1, ${reveals.WEEK_ALERT}) g`;
    const a = await reveals.claimRevealAlert(13, { ok: true });
    expect(a?.kind).toBe("week");
    expect(await reveals.claimRevealAlert(13, { ok: true })).toBeNull();
  });
});
