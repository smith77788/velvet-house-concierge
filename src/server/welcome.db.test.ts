import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Welcome series against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("welcome series (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let w: typeof import("./welcome");

  async function started(id: number, hoursAgo: number) {
    await sql()`
      INSERT INTO clients (tg_user_id, display_name, bot_started_at)
      VALUES (${id}, ${`u${id}`}, now() - make_interval(mins => ${Math.round(hoursAgo * 60)}))`;
  }
  const steps = async () =>
    Object.fromEntries((await w.takeDueWelcome()).map((d) => [d.userId, d.step]));
  const ageLastSent = (id: number, hours: number) =>
    sql()`UPDATE welcome_series SET last_sent_at = now() - make_interval(hours => ${hours})
          WHERE tg_user_id = ${id}`;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "welcome");
    process.env.ADMIN_IDS = "1";
    ({ sql } = await import("@/server/db"));
    const crm = await import("./crm");
    await crm.ensureCrmSchema();
    w = await import("./welcome");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("sends one step at a time, in order, with a gap, to new people only", async () => {
    await started(100, 0.5); // too early
    await started(101, 2); // step 1 due
    await started(102, 80); // late joiner: still starts with step 1
    await started(103, 24 * 10); // old base: never written to
    await started(1, 5); // admin
    expect(await steps()).toEqual({ 101: 1, 102: 1 });
    // Nothing twice, and no step 2 right after step 1.
    expect(await steps()).toEqual({});
    await ageLastSent(102, 21);
    expect(await steps()).toEqual({ 102: 2 });
    await ageLastSent(102, 21);
    expect(await steps()).toEqual({ 102: 3 });
    await ageLastSent(102, 30);
    expect(await steps()).toEqual({});
  });

  it("stops for a request and for 'don't send'", async () => {
    await started(200, 30);
    await started(201, 30);
    const { insertLead } = await import("./db");
    await insertLead({
      name: "x",
      city: "moscow",
      method: "telegram",
      contact: "@x",
      locale: "ru",
      tg_user_id: 200,
    });
    await w.stopWelcome(201);
    expect(await steps()).toEqual({});
  });

  it("opens the 48-hour trial once, only after step 3 and only for someone new", async () => {
    expect(await w.claimWelcomeTrial(101)).toEqual({ ok: false, reason: "not_offered" });
    const res = await w.claimWelcomeTrial(102);
    expect(res.ok).toBe(true);
    const [row] = await sql()<{ expires_at: Date; reminder_stage: number }[]>`
      SELECT expires_at, reminder_stage FROM club_access WHERE tg_user_id = 102 AND scope = 'all'`;
    expect((new Date(row.expires_at).getTime() - Date.now()) / 3_600_000).toBeCloseTo(48, 0);
    expect(row.reminder_stage).toBe(1);
    expect(await w.claimWelcomeTrial(102)).toEqual({ ok: false, reason: "already" });

    const stats = await w.welcomeStats(30);
    expect(stats.trials).toBe(1);
    expect(stats.reached[2]).toBe(1);
  });

  it("can be switched off by the owner", async () => {
    await started(300, 3);
    const { setSetting } = await import("./db");
    await setSetting(w.WELCOME_SETTING, "0");
    expect(await steps()).toEqual({});
    await setSetting(w.WELCOME_SETTING, "1");
    expect(await steps()).toEqual({ 300: 1 });
  });
});
