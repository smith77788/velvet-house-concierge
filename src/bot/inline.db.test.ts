import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Inline invitations (@bot in any chat) against a real Postgres, Telegram faked.

const BASE = process.env.TEST_DATABASE_URL;

type Call = { method: string; payload: Record<string, unknown> };

describe.skipIf(!BASE)("inline invitations (real DB)", () => {
  const GIVER = 7000;
  const calls: Call[] = [];
  let bot: import("grammy").Bot;
  let sql: typeof import("@/server/db").sql;
  let gifts: typeof import("@/server/gifts");
  let upd = 1;

  const user = (id: number) => ({ id, is_bot: false, first_name: `u${id}` });
  const last = (method: string) => calls.filter((c) => c.method === method).at(-1)!.payload;

  async function inline(from: number) {
    await bot.handleUpdate({
      update_id: upd++,
      inline_query: { id: `iq${upd}`, from: user(from), query: "", offset: "" },
    } as never);
    return last("answerInlineQuery").results as Array<{
      id: string;
      reply_markup: { inline_keyboard: { callback_data?: string; url?: string }[][] };
    }>;
  }
  async function press(from: number, data: string, inlineId = "im1") {
    await bot.handleUpdate({
      update_id: upd++,
      callback_query: {
        id: `cb${upd}`,
        from: user(from),
        chat_instance: "x",
        data,
        inline_message_id: inlineId,
      },
    } as never);
    return last("answerCallbackQuery");
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "inline");
    process.env.BOT_TOKEN = "123:fake";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: true, result: true }), { status: 200 })),
    );
    ({ sql } = await import("@/server/db"));
    gifts = await import("@/server/gifts");
    const club = await import("@/server/club");
    const { Bot } = await import("grammy");
    const { registerInline } = await import("./inline");
    bot = new Bot("123:fake", {
      botInfo: { id: 99, is_bot: true, first_name: "Bot", username: "test_bot" } as never,
    });
    bot.api.config.use(async (_prev, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      return { ok: true, result: true } as never;
    });
    registerInline(bot);
    await club.grantAccess(GIVER, "all", 30);
  });

  afterAll(async () => {
    await sql().end();
    vi.unstubAllGlobals();
  });

  it("offers a pass card only to guests with passes, and always a recommendation", async () => {
    expect((await inline(7100)).map((r) => r.id)).toEqual(["ref"]);
    const res = await inline(GIVER);
    expect(res.map((r) => r.id)).toEqual(["pass", "ref"]);
    expect(res[1].reply_markup.inline_keyboard[0][0].url).toMatch(/start=ref_/);
  });

  it("hands a new friend their own pass once, never to the giver or with a forged button", async () => {
    const data = (await inline(GIVER))[0].reply_markup.inline_keyboard[0][0].callback_data!;
    expect((await press(GIVER, data)).show_alert).toBe(true);
    expect((await press(7200, `ip:${GIVER}:000000000000`)).show_alert).toBe(true);

    const ok = await press(7200, data, "card-1");
    expect(ok.url).toMatch(/^https:\/\/t\.me\/test_bot\?start=g_[a-z2-9]{10}$/);
    expect(calls.some((c) => c.method === "editMessageText")).toBe(true);
    expect((await press(7201, data, "card-1")).show_alert).toBe(true);
    expect((await gifts.passQuota(GIVER)).left).toBe(2);

    // Someone who already has access is not new: no pass is spent on them.
    expect((await press(GIVER + 0, data, "card-2")).show_alert).toBe(true);
    const code = /g_([a-z2-9]{10})/.exec(String(ok.url))![1];
    await gifts.redeemGift(code, 7200);
    expect((await press(7200, data, "card-3")).text).toContain("только для тех");
    expect((await gifts.passQuota(GIVER)).left).toBe(2);
  });

  it("spends one pass per card even when two people tap it at the same moment", async () => {
    const before = (await gifts.passQuota(GIVER)).left;
    const data = (await inline(GIVER))[0].reply_markup.inline_keyboard[0][0].callback_data!;
    const tap = (from: number) =>
      bot.handleUpdate({
        update_id: upd++,
        callback_query: {
          id: `cb${upd}`,
          from: user(from),
          chat_instance: "x",
          data,
          inline_message_id: "card-race",
        },
      } as never);
    await Promise.all([tap(7300), tap(7301)]);
    expect((await gifts.passQuota(GIVER)).left).toBe(before - 1);
  });

  it("writes the card in the sender's language", async () => {
    await bot.handleUpdate({
      update_id: upd++,
      inline_query: {
        id: `iq${upd}`,
        from: { ...user(GIVER), language_code: "en" },
        query: "",
        offset: "",
      },
    } as never);
    const res = last("answerInlineQuery").results as Array<{ title: string }>;
    expect(res.map((r) => r.title).join(" ")).toContain("guest pass");
  });
});
