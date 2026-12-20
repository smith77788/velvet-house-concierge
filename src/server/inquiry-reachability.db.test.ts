import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const URL = process.env.TEST_DATABASE_URL;
const block = { ok: false, description: "Forbidden: bot was blocked by the user" };

describe.skipIf(!URL)("inquiry notification reachability receipts", () => {
  let db: typeof import("./db");
  let reach: typeof import("./bot-reachability");
  let notifyClient: typeof import("./inquiry").notifyClient;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(URL!, "inquiry_reach_receipt");
    process.env.BOT_TOKEN = "123:fixture";
    db = await import("./db");
    reach = await import("./bot-reachability");
    ({ notifyClient } = await import("./inquiry"));
    await reach.ensureBotReachability();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    await db.sql().end();
    await db.lockSql().end();
  });

  async function client(user: number) {
    await db.sql()`INSERT INTO clients (tg_user_id, display_name) VALUES (${user}, 'Synthetic')`;
  }

  function fakeSend(done: () => Promise<Response>) {
    const send = vi.fn(async (target: string) => {
      expect(target).toBe("https://api.telegram.org/bot123:fixture/sendMessage");
      return done();
    });
    vi.stubGlobal("fetch", send);
    return send;
  }

  async function nextTick() {
    const sent = Date.now();
    while (Date.now() <= sent) await new Promise((resolve) => setTimeout(resolve, 1));
  }

  it("does not mark an active guest blocked from an older inquiry send", async () => {
    const user = 4401;
    await client(user);
    const send = fakeSend(async () => {
      await nextTick();
      await reach.observeBotReachability(123, user, "active", "telegram-update");
      return Response.json(block, { status: 403 });
    });
    expect(await notifyClient(user, "Fixture only")).toBe(false);
    expect(await reach.botBlockedAt(user, 123)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not erase a newer confirmed block after an older accepted inquiry send", async () => {
    const user = 4402;
    await client(user);
    const send = fakeSend(async () => {
      await nextTick();
      await reach.observeBotReachability(123, user, "blocked", "telegram-update");
      return Response.json({ ok: true, result: { message_id: 1 } });
    });
    expect(await notifyClient(user, "Fixture only")).toBe(true);
    expect(await reach.botBlockedAt(user, 123)).not.toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps a current explicit refusal and attributes a delayed receipt to the sending bot", async () => {
    const user = 4403;
    await client(user);
    const send = fakeSend(async () => {
      vi.stubEnv("BOT_TOKEN", "456:fixture");
      return Response.json(block, { status: 403 });
    });
    expect(await notifyClient(user, "Fixture only")).toBe(false);
    expect(await reach.botBlockedAt(user, 123)).not.toBeNull();
    expect(await reach.botBlockedAt(user, 456)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("records a current block and suppresses a later send to that same bot chat", async () => {
    const user = 4404;
    await client(user);
    const send = fakeSend(async () => Response.json(block, { status: 403 }));
    expect(await notifyClient(user, "Fixture only")).toBe(false);
    expect(await reach.botBlockedAt(user, 123)).not.toBeNull();
    expect(await notifyClient(user, "Fixture only")).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
