/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";
import { Bot } from "grammy";

// Owner-only broadcast flow, without a database: gating, the compose prompt and
// the confirmation with the recipient count. The send loop itself is detached.

vi.mock("@/server/db", async (orig) => ({ ...(await orig<any>()), dbAvailable: () => true }));
vi.mock("@/server/broadcast", () => ({
  broadcastAudience: async () => [101, 102, 103],
  markBotBlocked: async () => {},
  optOutBroadcasts: async () => {},
}));

process.env.ADMIN_IDS = "5"; // id 5 is the owner

const { registerBroadcast } = await import("./broadcast");

function harness() {
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "b", username: "b" } as any,
  });
  const calls: { method: string; payload: any }[] = [];
  let mid = 100;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: method.startsWith("send") ? { message_id: ++mid } : true } as any;
  });
  registerBroadcast(bot);
  const fallthrough = vi.fn();
  bot.on("message", fallthrough);
  return { bot, calls, fallthrough };
}

let upd = 1;
const user = (id: number) => ({ id, is_bot: false, first_name: "G", language_code: "ru" });
const chat = (id: number) => ({ id, type: "private", first_name: "G" });
const text = (bot: Bot, from: number, t: string) =>
  bot.handleUpdate({
    update_id: upd++,
    message: {
      message_id: upd,
      date: 0,
      chat: chat(from),
      from: user(from),
      text: t,
      ...(t.startsWith("/")
        ? { entities: [{ type: "bot_command", offset: 0, length: t.length }] }
        : {}),
    },
  } as any);
const press = (bot: Bot, from: number, data: string) =>
  bot.handleUpdate({
    update_id: upd++,
    callback_query: {
      id: String(upd),
      from: user(from),
      chat_instance: "x",
      data,
      message: { message_id: 7, date: 0, chat: chat(from), text: "x" },
    },
  } as any);
const last = (calls: any[], method: string) =>
  calls.filter((c) => c.method === method).at(-1)?.payload;

describe("owner broadcast", () => {
  it("ignores /broadcast from non-owners", async () => {
    const { bot, calls, fallthrough } = harness();
    await text(bot, 9, "/broadcast");
    expect(calls.some((c) => c.method === "sendMessage")).toBe(false);
    expect(fallthrough).toHaveBeenCalled();
  });

  it("prompts the owner, then shows the recipient count to confirm", async () => {
    const { bot, calls } = harness();
    await text(bot, 5, "/broadcast");
    expect(last(calls, "sendMessage").text).toContain("Рассылка всем");

    // The owner's next message becomes the draft; the bot asks to confirm.
    await text(bot, 5, "Привет! Новые анкеты уже в каталоге.");
    const confirm = last(calls, "sendMessage");
    expect(confirm.text).toContain("Получателей: <b>3</b>");
    const data = confirm.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
    expect(data).toContain("bc:go");
    expect(data).toContain("bc:x");
  });

  it("cancels cleanly", async () => {
    const { bot, calls } = harness();
    await text(bot, 5, "/broadcast");
    await press(bot, 5, "bc:x");
    expect(last(calls, "sendMessage").text).toContain("отменена");
  });
});
