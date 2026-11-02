import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Full block of a guest, against a real Postgres ("<name>_client_ban").

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("client ban (real DB)", () => {
  let ban: typeof import("./client-ban");
  let auth: typeof import("./telegram-auth");
  let stop: typeof import("./client-stoplist");
  let sql: typeof import("./db").sql;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "client_ban");
    process.env.ADMIN_IDS = "1";
    ({ sql } = await import("./db"));
    ban = await import("./client-ban");
    auth = await import("./telegram-auth");
    stop = await import("./client-stoplist");
  });

  afterAll(async () => {
    delete process.env.ADMIN_IDS;
    auth.setBannedIds([]);
    await sql().end();
  });

  it("blocks a person who never wrote to the bot, and lifts the block", async () => {
    const r = await ban.setBanByTg(555, true, { id: 1, username: "owner" }, "спам");
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(auth.isBannedId(555)).toBe(true);
    const [c] = await sql()<
      { status: string }[]
    >`SELECT status FROM clients WHERE tg_user_id = 555`;
    expect(c.status).toBe("blocked");
    // Every stop-list door holds them too.
    expect(await stop.onStoplist(555)).toBe(true);

    const again = await ban.setBanByTg(555, true, null);
    expect(again).toMatchObject({ ok: true, changed: false });

    const off = await ban.setBanByTg(555, false, null);
    expect(off).toMatchObject({ ok: true, changed: true });
    expect(auth.isBannedId(555)).toBe(false);
    const [after] = await sql()<
      { status: string }[]
    >`SELECT status FROM clients WHERE tg_user_id = 555`;
    expect(after.status).toBe("paused");
    const events = await sql()<{ kind: string }[]>`
      SELECT e.kind FROM client_events e JOIN clients c ON c.id = e.client_id
      WHERE c.tg_user_id = 555 ORDER BY e.created_at`;
    expect(events.map((e) => e.kind)).toEqual(["banned", "unbanned"]);
  });

  it("refuses to block staff, and picks up a status set elsewhere", async () => {
    expect(await ban.setBanByTg(1, true, null)).toEqual({ ok: false, reason: "staff" });
    await sql()`INSERT INTO clients (tg_user_id, display_name, status) VALUES (777, 'x', 'blocked')`;
    await ban.refreshBans();
    expect(auth.isBannedId(777)).toBe(true);
  });
});
