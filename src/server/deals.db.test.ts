import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Deal funnel sweep against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("deals (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let d: typeof import("./deals");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "deals");
    process.env.ADMIN_IDS = "1";
    ({ sql } = await import("@/server/db"));
    await import("./db").then((db) => db.ensureSchema());
    d = await import("./deals");
    await d.ensureDealsSchema();
  });

  afterAll(async () => {
    await sql().end();
  });

  it("advances from CRM signals, records history, honours manual changes", async () => {
    const [c] = await sql()<{ id: string }[]>`
      INSERT INTO clients (tg_user_id, display_name) VALUES (700, 'Гость') RETURNING id`;
    await sql()`INSERT INTO client_events (client_id, kind, summary)
      VALUES (${c.id}, 'app_open', 'Открыл приложение')`;
    expect(await d.advanceDeals()).toBe(1);
    expect((await d.dealOf(c.id)).deal?.stage).toBe("interest");
    await sql()`INSERT INTO client_messages (client_id, direction, text) VALUES (${c.id}, 'out', 'Здравствуйте')`;
    await d.advanceDeals();
    expect((await d.dealOf(c.id)).deal?.stage).toBe("contact");
    // A request moves the deal to talks, closing it as done to won.
    await sql()`INSERT INTO leads (name, tg_user_id, client_id, status) VALUES ('Гость', 700, ${c.id}, 'new')`;
    await d.advanceDeals();
    expect((await d.dealOf(c.id)).deal?.stage).toBe("talks");
    // A manager steps in: back to "offer" by hand, with an amount.
    await d.updateDeal(c.id, { stage: "offer", amount: 1500, currency: "EUR" }, "Анна");
    await d.advanceDeals();
    const mid = await d.dealOf(c.id);
    expect(mid.deal).toMatchObject({ stage: "offer", amount: 1500, currency: "EUR", manual: true });
    // Closing the request later wins the deal.
    await sql()`UPDATE leads SET status = 'closed', outcome = 'done', closed_at = now() + interval '1 second'`;
    await d.advanceDeals();
    const end = await d.dealOf(c.id);
    expect(end.deal?.stage).toBe("won");
    expect(end.history.map((h) => [h.from, h.to, h.actor])).toEqual([
      ["offer", "won", "авто"],
      ["talks", "offer", "Анна"],
      ["contact", "talks", "авто"],
      ["interest", "contact", "авто"],
      [null, "interest", "авто"],
    ]);
    const board = await d.dealBoard();
    expect(board).toHaveLength(1);
    expect(board[0]).toMatchObject({ stage: "won", amount: 1500, name: "Гость" });
  });
});
