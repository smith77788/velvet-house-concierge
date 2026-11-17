import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Per-manager scoreboard for the owner, against a real Postgres: who took
// requests, how fast, and who closed them won/lost.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("manager scoreboard (real DB)", () => {
  let sql: typeof import("./db").sql;
  let analytics: typeof import("./analytics");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "mgr_scores");
    ({ sql } = await import("./db"));
    analytics = await import("./analytics");
    await analytics.ensureAnalyticsSchema();
    await (await import("./crm")).ensureCrmSchema();
  });

  afterAll(async () => {
    await sql().end();
  });

  it("attributes response time and outcomes to the manager who acted", async () => {
    const s = sql();
    const lead = async () => {
      const [l] = await s<{ id: string }[]>`
        INSERT INTO leads ${s({ method: "telegram", contact: "x", status: "new" })} RETURNING id`;
      return l.id;
    };
    const a = await lead();
    const b = await lead();
    // @anna takes both, 10 and 20 minutes after creation, and wins a, loses b.
    await s`INSERT INTO lead_status_log ${s({ lead_id: a, status: "in_progress", actor: "@anna" })}`;
    await s`UPDATE lead_status_log SET created_at = now() - interval '0 min' WHERE lead_id = ${a}`;
    await s`UPDATE leads SET created_at = now() - interval '10 min' WHERE id = ${a}`;
    await s`INSERT INTO lead_status_log ${s({ lead_id: b, status: "in_progress", actor: "@anna" })}`;
    await s`UPDATE leads SET created_at = now() - interval '20 min' WHERE id = ${b}`;
    await s`UPDATE leads SET outcome = 'done' WHERE id = ${a}`;
    await s`INSERT INTO lead_status_log ${s({ lead_id: a, status: "closed", actor: "@anna" })}`;
    await s`UPDATE leads SET outcome = 'lost' WHERE id = ${b}`;
    await s`INSERT INTO lead_status_log ${s({ lead_id: b, status: "closed", actor: "@anna" })}`;
    // A reply in the archive counts, the bot's does not.
    const [c] = await s<
      { id: string }[]
    >`INSERT INTO clients ${s({ display_name: "Гость" })} RETURNING id`;
    await s`INSERT INTO client_messages ${s({ client_id: c.id, direction: "out", text: "hi", author: "@anna", delivered: true })}`;
    await s`INSERT INTO client_messages ${s({ client_id: c.id, direction: "out", text: "auto", author: "бот", delivered: true })}`;

    const scores = await analytics.managerScoreboard(30);
    expect(scores).toHaveLength(1);
    const anna = scores[0];
    expect(anna.name).toBe("@anna");
    expect(anna.taken).toBe(2);
    expect(anna.won).toBe(1);
    expect(anna.lost).toBe(1);
    expect(anna.replies).toBe(1);
    expect(anna.medianMinutes).toBeGreaterThanOrEqual(10);
    expect(anna.medianMinutes).toBeLessThanOrEqual(20);
  });
});
