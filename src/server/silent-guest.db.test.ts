import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// The quiet-after-a-quote follow-up picks exactly the right requests.
// Against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("guests who went quiet after an answer (real DB)", () => {
  let sql: typeof import("./db").sql;
  let silentGuests: typeof import("./silent-guest").silentGuests;

  const clientOf = async (tg: number) => {
    const [c] = await sql()<{ id: string }[]>`
      INSERT INTO clients (tg_user_id, display_name, source) VALUES (${tg}, ${`g${tg}`}, 'бот')
      RETURNING id`;
    return c.id;
  };
  const leadOf = async (clientId: string, tg: number, status = "in_progress") => {
    const [l] = await sql()<{ id: string }[]>`
      INSERT INTO leads (name, city, method, contact, status, client_id, tg_user_id)
      VALUES ('Гость', 'moscow', 'telegram', ${`@g${tg}`}, ${status}, ${clientId}, ${tg})
      RETURNING id`;
    return l.id;
  };
  const say = async (
    clientId: string,
    direction: "in" | "out",
    author: string | null,
    hoursAgo: number,
  ) => {
    await sql()`
      INSERT INTO client_messages (client_id, direction, text, author, delivered, created_at)
      VALUES (${clientId}, ${direction}, 'x', ${author}, true,
        now() - make_interval(hours => ${hoursAgo}::int))`;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "silentguest");
    const db = await import("./db");
    sql = db.sql;
    await db.ensureSchema();
    const crm = await import("./crm");
    await crm.ensureCrmSchema();
    const reminders = await import("./reminders");
    await reminders.ensureReminderSchema();
    ({ silentGuests } = await import("./silent-guest"));
  });

  afterAll(async () => {
    await (await import("./db")).sql().end({ timeout: 1 });
  });

  it("takes a request whose last word was a manager's, a day ago", async () => {
    const c = await clientOf(101);
    const lead = await leadOf(c, 101);
    await say(c, "in", null, 30);
    await say(c, "out", "@manager", 26);
    expect((await silentGuests()).map((g) => g.leadId)).toEqual([lead]);
  });

  it("leaves alone a fresh answer, the bot's own messages and a guest who replied", async () => {
    const fresh = await clientOf(102);
    await leadOf(fresh, 102);
    await say(fresh, "out", "@manager", 2);

    const botOnly = await clientOf(103);
    await leadOf(botOnly, 103);
    await say(botOnly, "out", "бот", 30);

    const answered = await clientOf(104);
    await leadOf(answered, 104);
    await say(answered, "out", "@manager", 30);
    await say(answered, "in", null, 1);

    const closed = await clientOf(105);
    await leadOf(closed, 105, "closed");
    await say(closed, "out", "@manager", 30);

    const stale = await clientOf(106);
    await leadOf(stale, 106);
    await say(stale, "out", "@manager", 24 * 9);

    const ids = (await silentGuests()).map((g) => g.tgUserId).map(Number);
    expect(ids).toEqual([101]);
  });

  it("does not come back for a request already followed up, nor for a blocked bot", async () => {
    await sql()`INSERT INTO lead_reminders (lead_id, kind, sent_at)
      SELECT id, 'silent', now() FROM leads WHERE tg_user_id = 101`;
    const blocked = await clientOf(107);
    await leadOf(blocked, 107);
    await say(blocked, "out", "@manager", 30);
    await sql()`UPDATE clients SET bot_blocked_at = now() WHERE tg_user_id = 107`;
    expect(await silentGuests()).toEqual([]);
  });
});
