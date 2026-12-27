import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Broadcast audience, queue and the «active / blocked» status, on a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("broadcasts (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let b: typeof import("./broadcast");

  async function client(id: number, extra: { started?: boolean; city?: string } = {}) {
    await sql()`
      INSERT INTO clients (tg_user_id, display_name, bot_started_at, city)
      VALUES (${id}, ${`u${id}`}, ${extra.started === false ? null : sql()`now()`}, ${extra.city ?? ""})`;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "broadcast");
    process.env.ADMIN_IDS = "1";
    ({ sql } = await import("@/server/db"));
    b = await import("./broadcast");
    await b.ensureBroadcastSchema();
    await client(1); // the owner: never a recipient
    await client(10, { city: "moscow" });
    await client(11);
    await client(12, { started: false }); // opened only the Mini App
    await client(13);
    await client(14);
  });

  afterAll(async () => {
    await sql().end();
  });

  it("marks blocked and active again, keeping the first date and the card history", async () => {
    expect(await b.markBotBlocked(13)).toBe(true);
    expect(await b.markBotBlocked(13)).toBe(false);
    expect(await b.blockedTgIds()).toEqual([13]);
    const [ev] = await sql()<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM client_events e JOIN clients c ON c.id = e.client_id
      WHERE c.tg_user_id = 13 AND e.kind = 'bot_blocked'`;
    expect(ev.n).toBe(1);
    expect(await b.markBotActive(13)).toBe(true);
    expect(await b.blockedTgIds()).toEqual([]);
    await b.markBotBlocked(13);
  });

  it("reaches people who opened the bot or the app, did not block it and did not opt out", async () => {
    await b.optOutBroadcasts(14);
    expect((await b.audienceIds({ segment: "all" })).sort()).toEqual([10, 11, 12]);
    expect(await b.audienceIds({ segment: "all", city: "moscow" })).toEqual([10]);
    expect(await b.audienceIds({ segment: "news" })).toEqual([]);
    const base = await b.botBaseCounts();
    expect(base).toMatchObject({ active: 3, blocked: 1, optedOut: 1, never: 1 });
  });

  it("queues one broadcast at a time and counts each outcome", async () => {
    const created = await b.createBroadcast({
      text: "Привет",
      button: "catalog",
      audience: { segment: "all" },
      createdBy: "@owner",
      createdById: 1,
    });
    expect(created.total).toBe(3);
    await expect(
      b.createBroadcast({
        text: "Ещё",
        button: "none",
        audience: { segment: "all" },
        createdBy: "@owner",
        createdById: 1,
      }),
    ).rejects.toThrow(/другая рассылка/);
    const active = await b.activeBroadcast();
    expect(active?.id).toBe(created.id);
    expect(active?.status).toBe("running");
    const ids = await b.pendingRecipients(created.id);
    expect(ids).toEqual([10, 11, 12]);
    await b.markRecipient(created.id, 10, "sent");
    await b.markRecipient(created.id, 11, "blocked", "Forbidden: bot was blocked by the user");
    await b.markRecipient(created.id, 12, "in_app");
    expect(await b.pendingRecipients(created.id)).toEqual([]);
    const done = await b.finishBroadcast(created.id);
    expect(done).toMatchObject({
      status: "done",
      sent: 1,
      inApp: 1,
      blocked: 1,
      failed: 0,
      total: 3,
    });
    expect(await b.activeBroadcast()).toBeNull();
  });

  it("counts requests that recipients sent after the message", async () => {
    await sql()`INSERT INTO leads (tg_user_id, name, contact) VALUES (10, 'u10', '@u10')`;
    const [last] = await b.listBroadcasts(1);
    expect(last.requests).toBe(1);
  });

  it("a cancelled broadcast is not worked on", async () => {
    const c = await b.createBroadcast({
      text: "x",
      button: "none",
      audience: { segment: "all" },
      createdBy: "@owner",
      createdById: 1,
    });
    expect(await b.cancelBroadcast(c.id)).toBe(true);
    expect(await b.activeBroadcast()).toBeNull();
  });
});
