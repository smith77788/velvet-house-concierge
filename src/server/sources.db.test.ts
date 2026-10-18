import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Source report against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("source report (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let src: typeof import("./sources");

  async function started(id: number, param: string | null, daysAgo = 1) {
    await sql()`
      INSERT INTO clients (tg_user_id, display_name, bot_started_at, start_param)
      VALUES (${id}, ${`u${id}`}, now() - make_interval(days => ${daysAgo}), ${param})`;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "sources");
    ({ sql } = await import("@/server/db"));
    const crm = await import("./crm");
    await crm.ensureCrmSchema();
    src = await import("./sources");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("counts people, requests and payments per link for the period", async () => {
    await started(1, "src_lux");
    await started(2, "src_lux");
    await started(3, "src_lux");
    await started(4, null);
    await started(5, "src_old", 60); // outside 30 days
    const { insertLead } = await import("./db");
    await insertLead({
      name: "x",
      city: "moscow",
      method: "telegram",
      contact: "@x",
      locale: "ru",
      tg_user_id: 1,
    });
    await src.sourceReport(1); // creates the club tables
    await sql()`
      INSERT INTO club_payments (tg_user_id, plan, days, stars, charge_id)
      VALUES (2, 'month', 30, 1000, 'c1')`;
    const rows = await src.sourceReport(30);
    expect(rows).toEqual([
      { label: "lux", own: true, people: 3, requested: 1, paid: 1 },
      { label: "без метки (сами нашли бота)", own: false, people: 1, requested: 0, paid: 0 },
    ]);
  });

  it("divides what a link cost by everyone it ever brought", async () => {
    await src.setSourceCost("lux", 6000);
    await src.setSourceCost("ghost", 1000);
    const rows = await src.sourceCosts();
    expect(rows).toEqual([
      { name: "lux", rub: 6000, people: 3, requested: 1, paid: 1 },
      { name: "ghost", rub: 1000, people: 0, requested: 0, paid: 0 },
    ]);
    await src.setSourceCost("ghost", 0);
    expect((await src.sourceCosts()).map((r) => r.name)).toEqual(["lux"]);
  });
});
