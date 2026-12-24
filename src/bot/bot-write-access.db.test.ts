import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Bot } from "grammy";
import { freshDatabase } from "@/test-utils/fresh-db";

const BASE = process.env.TEST_DATABASE_URL;
const BOT_ID = 123;
const USER = 980001;

describe.skipIf(!BASE)("Telegram's write permission update (real DB; no Telegram network)", () => {
  let bot: Bot;
  let sql: typeof import("@/server/db").sql;
  const api = vi.fn();
  let updateId = 10;

  beforeAll(async () => {
    vi.stubEnv("BOT_TOKEN", `${BOT_ID}:fake`);
    process.env.DATABASE_URL = await freshDatabase(BASE!, "write_access");
    ({ sql } = await import("@/server/db"));
    const { configureHandlers } = await import("./index");
    bot = new Bot(`${BOT_ID}:fake`, {
      botInfo: { id: BOT_ID, is_bot: true, first_name: "Entry", username: "EntryBot" } as never,
    });
    bot.api.config.use(async (_next, method) => {
      api(method);
      return { ok: true, result: true } as never;
    });
    configureHandlers(bot, { primary: false });
  });

  afterAll(async () => {
    await sql?.().end();
    vi.unstubAllEnvs();
  });

  async function consent(
    chatId: number,
    fromId: number | undefined,
    chatType = "private",
    date = Math.floor(Date.now() / 1000),
  ) {
    await bot.handleUpdate({
      update_id: updateId++,
      message: {
        message_id: updateId,
        date,
        chat: { id: chatId, type: chatType, first_name: "Fixture" },
        ...(fromId == null ? {} : { from: { id: fromId, is_bot: false, first_name: "Fixture" } }),
        write_access_allowed: { from_request: true },
      },
    } as never);
  }

  it("creates the client and remembers only the exact bot's write access without claiming /start", async () => {
    await consent(USER, USER);
    const [row] = await sql()<{ bot_started_at: Date | null; state: string; kind: string }[]>`
      SELECT c.bot_started_at, r.state, e.kind FROM clients c
      JOIN bot_chat_reachability r ON r.tg_user_id=c.tg_user_id AND r.bot_id=${BOT_ID}
      JOIN client_events e ON e.client_id=c.id AND e.kind='bot_write_allowed'
      WHERE c.tg_user_id=${USER}`;
    expect(row).toEqual({ bot_started_at: null, state: "active", kind: "bot_write_allowed" });
    expect(api).not.toHaveBeenCalled();
  });

  it("keeps a recorded block when an older or same-second grant arrives late", async () => {
    const id = USER - 20;
    const second = Math.floor(Date.now() / 1000);
    const { trackTelegram } = await import("@/server/crm");
    await trackTelegram({ id, first_name: "Fixture" }, "bot_blocked", {
      botId: BOT_ID,
      observedAt: new Date(second * 1000),
    });
    const read = () => sql()<{ state: string; blocked: boolean }[]>`
      SELECT r.state, c.bot_blocked_at IS NOT NULL AS blocked FROM bot_chat_reachability r
      JOIN clients c ON c.tg_user_id=r.tg_user_id
      WHERE r.bot_id=${BOT_ID} AND r.tg_user_id=${id}`;
    await consent(id, id, "private", second - 1);
    expect(await read()).toEqual([{ state: "blocked", blocked: true }]);
    await consent(id, id, "private", second);
    expect(await read()).toEqual([{ state: "blocked", blocked: true }]);
    await consent(id, id, "private", second + 1);
    expect(await read()).toEqual([{ state: "active", blocked: false }]);
  });

  it.each([
    ["member", "kicked", "active", "bot_unblocked"],
    ["kicked", "member", "blocked", "bot_blocked"],
  ] as const)(
    "does not add a false CRM event when %s precedes a delayed %s update",
    async (current, stale, expectedState, expectedEvent) => {
      const id = USER - (current === "member" ? 22 : 23);
      const member = (status: string) => ({
        status,
        user: { id: BOT_ID, is_bot: true, first_name: "Entry" },
      });
      const update = (status: string, date: number) =>
        bot.handleUpdate({
          update_id: updateId++,
          my_chat_member: {
            chat: { id, type: "private", first_name: "Fixture" },
            from: { id, is_bot: false, first_name: "Fixture" },
            date,
            old_chat_member: member(status === "member" ? "kicked" : "member"),
            new_chat_member: member(status),
          },
        } as never);
      const now = Math.floor(Date.now() / 1000);
      await update(current, now);
      await update(stale, now - 5);
      const [row] = await sql()<{ state: string; blocked: boolean }[]>`
        SELECT r.state, c.bot_blocked_at IS NOT NULL AS blocked FROM bot_chat_reachability r
        JOIN clients c ON c.tg_user_id=r.tg_user_id WHERE r.bot_id=${BOT_ID} AND r.tg_user_id=${id}`;
      expect(row).toEqual({ state: expectedState, blocked: expectedState === "blocked" });
      const events = await sql()<{ kind: string }[]>`
        SELECT e.kind FROM client_events e JOIN clients c ON e.client_id=c.id
        WHERE c.tg_user_id=${id} AND e.kind IN ('bot_blocked', 'bot_unblocked')`;
      expect(events).toEqual([{ kind: expectedEvent }]);
      expect(api).not.toHaveBeenCalled();
    },
  );

  it("accepts Telegram's private service message without an optional sender", async () => {
    const id = USER - 21;
    await consent(id, undefined);
    const [row] = await sql()<{ state: string }[]>`
      SELECT state FROM bot_chat_reachability WHERE bot_id=${BOT_ID} AND tg_user_id=${id}`;
    expect(row?.state).toBe("active");
  });

  it("does not grant access for group or mismatched service messages", async () => {
    await consent(-1000100, USER + 1, "supergroup");
    await consent(USER + 1, USER + 2);
    const rows =
      await sql()`SELECT tg_user_id FROM bot_chat_reachability WHERE tg_user_id > ${USER}`;
    expect(rows).toHaveLength(0);
  });
});
