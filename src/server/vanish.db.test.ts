import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Vanishing chat queue against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("vanishing chat (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let v: typeof import("./vanish");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "vanish");
    ({ sql } = await import("@/server/db"));
    v = await import("./vanish");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("queues only for guests with the timer on and hands out what is due", async () => {
    await v.noteVanishing(10, [1, 2]); // off: nothing
    expect(await v.pendingVanishing(10)).toBe(0);

    await v.setVanishTimer(10, 60);
    expect(v.vanishTimerOf(10)).toBe(60);
    await v.noteVanishing(10, [1, 2, 2]);
    expect(await v.pendingVanishing(10)).toBe(2);
    expect(await v.takeDueVanishing()).toEqual([]);

    await sql()`UPDATE vanish_queue SET sent_at = now() - interval '61 minutes',
      delete_at = now() - interval '1 minute' WHERE message_id = 1`;
    const due = await v.takeDueVanishing();
    expect(due.map((r) => r.message_id)).toEqual([1]);
    expect(await v.pendingVanishing(10)).toBe(1);
  });

  it("a new timer reschedules waiting messages; erase-now takes the whole chat", async () => {
    await v.setVanishTimer(11, 1440);
    await v.noteVanishing(11, [5, 6]);
    await sql()`UPDATE vanish_queue SET sent_at = now() - interval '2 hours' WHERE chat_id = 11`;
    await v.setVanishTimer(11, 60);
    expect((await v.takeDueVanishing()).filter((r) => Number(r.chat_id) === 11)).toHaveLength(2);

    await v.noteVanishing(11, [7, 8]);
    const all = await v.takeDueVanishing({ chatId: 11 });
    expect(all.map((r) => r.message_id).sort()).toEqual([7, 8]);
  });

  it("drops what Telegram can no longer delete and forgets on off", async () => {
    await v.setVanishTimer(12, 360);
    await v.noteVanishing(12, [1]);
    await sql()`UPDATE vanish_queue SET sent_at = now() - interval '48 hours' WHERE chat_id = 12`;
    await v.takeDueVanishing();
    expect(await v.pendingVanishing(12)).toBe(0);

    await v.noteVanishing(12, [2]);
    await v.setVanishTimer(12, 0);
    expect(v.vanishTimerOf(12)).toBe(0);
    expect(await v.pendingVanishing(12)).toBe(0);
  });

  it("reloads timers from the database", async () => {
    await v.setVanishTimer(13, 360);
    await sql()`INSERT INTO vanish_settings (tg_user_id, ttl_minutes) VALUES (14, 60)`;
    await v.loadVanishTimers();
    expect(v.vanishTimerOf(13)).toBe(360);
    expect(v.vanishTimerOf(14)).toBe(60);
  });
});
