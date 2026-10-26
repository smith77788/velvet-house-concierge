import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Interest signals against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("warm signals (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let w: typeof import("./warm-signals");

  async function guest(tg: number, opts: { daysAgo?: number; viewMinsAgo?: number } = {}) {
    const [c] = await sql()<{ id: string }[]>`
      INSERT INTO clients (tg_user_id, display_name, bot_started_at)
      VALUES (${tg}, ${`u${tg}`}, now() - make_interval(days => ${opts.daysAgo ?? 0}))
      RETURNING id`;
    await sql()`
      INSERT INTO client_events (client_id, kind, summary, created_at)
      VALUES (${c.id}, 'profile_view', 'Смотрел анкету: Ева',
        now() - make_interval(mins => ${opts.viewMinsAgo ?? 5}))`;
    return c.id;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "warm");
    process.env.ADMIN_IDS = "1";
    ({ sql } = await import("@/server/db"));
    const crm = await import("./crm");
    await crm.ensureCrmSchema();
    await import("./db").then((db) => db.ensureSchema());
    w = await import("./warm-signals");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("alerts once about fresh interest from new guests without a request", async () => {
    const fresh = await guest(200);
    await guest(201, { viewMinsAgo: 120 }); // stale view
    await guest(202, { daysAgo: 30 }); // old base
    const blocked = await guest(203);
    await sql()`UPDATE clients SET status = 'blocked' WHERE id = ${blocked}`;
    await guest(1); // an admin
    const first = await w.takeWarmSignals();
    expect(first.map((x) => x.clientId)).toEqual([fresh]);
    expect(first[0].viewed).toEqual(["Ева"]);
    expect(await w.takeWarmSignals()).toEqual([]);
    // A day later the same guest can warm up again.
    await sql()`UPDATE warm_signals SET sent_at = now() - interval '21 hours'`;
    expect((await w.takeWarmSignals()).map((x) => x.clientId)).toEqual([fresh]);
  });
});
