import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// "Где теряются заявки" against a real Postgres, with the module never switched on.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("source funnel (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let db: typeof import("@/server/db");
  let funnel: typeof import("./funnel");

  async function client(extra: Record<string, unknown>): Promise<string> {
    const [r] = await sql()<{ id: string }[]>`
      INSERT INTO clients ${sql()({ display_name: "c", ...extra })} RETURNING id`;
    return r.id;
  }
  async function request(clientId: string, ageMinutes: number): Promise<string> {
    const id = await db.insertLead({
      name: "g",
      city: "moscow",
      method: "telegram",
      contact: "@g",
      locale: "ru",
    });
    await sql()`UPDATE leads SET client_id = ${clientId},
      created_at = now() - make_interval(mins => ${ageMinutes}) WHERE id = ${id}`;
    return id;
  }
  async function answer(leadId: string, afterMinutes: number) {
    await sql()`INSERT INTO lead_status_log (lead_id, status, actor, created_at)
      SELECT id, 'in_progress', 'm', created_at + make_interval(mins => ${afterMinutes})
      FROM leads WHERE id = ${leadId}`;
    await sql()`UPDATE leads SET status = 'in_progress' WHERE id = ${leadId}`;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "marketing_funnel");
    db = await import("@/server/db");
    ({ sql } = db);
    funnel = await import("./funnel");
    await import("@/server/crm").then((c) => c.ensureCrmSchema());
    await import("@/server/analytics").then((a) => a.ensureAnalyticsSchema());
  });

  afterAll(async () => {
    await sql().end();
  });

  it("shows per source what was answered, what waits and what took place", async () => {
    const ad = await client({ start_param: "src_lux", source: "бот" });
    const site = await client({ source: "сайт" });
    await request(ad, 180); // nobody answered for three hours
    await request(ad, 10); // fresh: not yet "waiting"
    const lost = await request(ad, 300);
    await answer(lost, 20);
    await db.updateLeadStatus(lost, "closed", "lost");
    const ok = await request(site, 400);
    await answer(ok, 6);
    await db.updateLeadStatus(ok, "closed", "done");
    await request(site, 60 * 24 * 40); // outside a 30-day window

    const rows = await funnel.sourceFunnel({ days: 30, exact: true });
    const lux = rows.find((r) => r.source === "lux")!;
    const web = rows.find((r) => r.source === "site")!;
    expect(rows[0].source).toBe("lux");
    expect(lux).toMatchObject({
      people: 1,
      requests: 3,
      answered: 1,
      waiting: 1,
      lost: 1,
      done: 0,
      medianAnswerMinutes: 20,
    });
    expect(web).toMatchObject({
      requests: 1,
      answered: 1,
      waiting: 0,
      done: 1,
      paid: 1,
      medianAnswerMinutes: 6,
    });

    const longer = await funnel.sourceFunnel({ days: 90, exact: true });
    expect(longer.find((r) => r.source === "site")!.requests).toBe(2);
  });
});
