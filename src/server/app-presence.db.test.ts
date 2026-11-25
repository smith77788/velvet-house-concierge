import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Live presence and "came back" alerts against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;
const PROFILE = "11111111-1111-4111-8111-111111111111";

describe.skipIf(!BASE)("app presence (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let p: typeof import("./app-presence");

  async function guest(tg: number) {
    const [c] = await sql()<{ id: string }[]>`
      INSERT INTO clients (tg_user_id, display_name, bot_started_at)
      VALUES (${tg}, ${`u${tg}`}, now() - interval '3 days') RETURNING id`;
    return c.id;
  }
  /** Move a client's visits back in time, as if they happened earlier. */
  async function age(clientId: string, mins: number) {
    await sql()`UPDATE app_sessions SET
      started_at = started_at - make_interval(mins => ${mins}),
      last_seen_at = last_seen_at - make_interval(mins => ${mins})
      WHERE client_id = ${clientId}`;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "presence");
    process.env.ADMIN_IDS = "1";
    ({ sql } = await import("@/server/db"));
    await import("./db").then((db) => db.ensureSchema());
    p = await import("./app-presence");
    await p.ensurePresenceSchema();
  });

  afterAll(async () => {
    await sql().end();
  });

  it("maps paths to screen kinds only", () => {
    expect(p.screenOf("/")).toBe("home");
    expect(p.screenOf(`/profiles/${PROFILE}?sel=x`)).toBe("profile");
    expect(p.screenOf("/profiles?city=x")).toBe("catalog");
    expect(p.screenOf(`/book/${PROFILE}`)).toBe("booking");
    expect(p.screenOf("/whatever")).toBe("other");
  });

  it("groups heartbeats into one visit and shows who is live", async () => {
    const id = await guest(300);
    const a = await p.recordBeat(300, { path: "/" });
    const b = await p.recordBeat(300, {
      path: `/profiles/${PROFILE}`,
      profileId: PROFILE,
      profileName: "Ева",
    });
    expect(b).toBe(a);
    const live = await p.livePresence();
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({
      clientId: id,
      live: true,
      screen: "profile",
      profileName: "Ева",
      views: ["Ева"],
      visits7d: 1,
    });
    // Hidden: still in the recent list, no longer live.
    await p.recordBeat(300, { path: `/profiles/${PROFILE}`, hidden: true });
    expect((await p.livePresence())[0]).toMatchObject({ live: false, profileName: "Ева" });
    // Unknown users and admins never show up.
    expect(await p.recordBeat(999, { path: "/" })).toBeNull();
    await guest(1);
    await p.recordBeat(1, { path: "/" });
    expect((await p.livePresence()).map((g) => g.clientId)).toEqual([id]);
  });

  it("alerts once when a guest comes back, naming repeat views", async () => {
    const id = await guest(400);
    await p.recordBeat(400, {
      path: `/profiles/${PROFILE}`,
      profileId: PROFILE,
      profileName: "Мила",
    });
    // The first visit is not a return.
    await age(id, 3);
    expect(await p.takeReturnSignals()).toEqual([]);
    // A day later the guest opens the app again and looks at Мила again.
    await age(id, 24 * 60);
    await p.recordBeat(400, {
      path: `/profiles/${PROFILE}`,
      profileId: PROFILE,
      profileName: "Мила",
    });
    expect(await p.takeReturnSignals()).toEqual([]); // still settling
    await sql()`UPDATE app_sessions SET started_at = started_at - interval '2 minutes'
      WHERE client_id = ${id} AND started_at > now() - interval '1 hour'`;
    const [sig] = await p.takeReturnSignals();
    expect(sig).toMatchObject({
      clientId: id,
      views: ["Мила"],
      repeatViews: [{ name: "Мила", times: 1 }],
      visits7d: 2,
      leads: 0,
    });
    expect(sig.hoursSincePrev).toBeGreaterThan(23);
    expect(await p.takeReturnSignals()).toEqual([]);
    // A third visit an hour later stays quiet: cooldown.
    await age(id, 60);
    await p.recordBeat(400, { path: "/book/x" });
    expect(await p.takeReturnSignals()).toEqual([]);
  });

  it("turns off with the setting", async () => {
    const { setSetting } = await import("./db");
    await setSetting(p.RETURN_SETTING, "0");
    expect(await p.returnSignalsEnabled()).toBe(false);
  });
});
