/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";
import { Bot } from "grammy";

// «Создать своего бота»: only the owner can add a mirror; a guest's /mirror is
// ignored (a bot token could sign any user in). Owner can list/toggle mirrors.
// The data layer is mocked.

vi.mock("@/server/db", async (orig) => ({ ...(await orig<any>()), dbAvailable: () => true }));
const addMirror = vi.fn(async (_t: string, _by: number | null) => ({
  ok: true as const,
  botId: 42,
  username: "my_mirror_bot",
  existed: false,
}));
vi.mock("@/server/mirror", () => ({
  addMirror: (...a: any[]) => (addMirror as any)(...a),
  listMirrors: async () => [
    {
      botId: 42,
      username: "my_mirror_bot",
      createdBy: 7,
      active: true,
      createdAt: "",
      lastError: null,
    },
  ],
  setMirrorActive: async () => {},
}));

process.env.ADMIN_IDS = "5";
const { registerMirror } = await import("./mirror");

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
  registerMirror(bot);
  const fallthrough = vi.fn();
  bot.on("message", fallthrough);
  return { bot, calls };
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
        ? { entities: [{ type: "bot_command", offset: 0, length: t.split(" ")[0].length }] }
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
const last = (calls: any[], m: string) => calls.filter((c) => c.method === m).at(-1)?.payload;

describe("mirror bot creation", () => {
  it("ignores /mirror and the mirror button from a guest, and never stores a token", async () => {
    addMirror.mockClear();
    const { bot, calls } = harness();
    await text(bot, 9, "/mirror");
    await press(bot, 9, "mir:new");
    expect(calls.some((c) => c.method === "sendMessage")).toBe(false);
    await text(bot, 9, "987654:AAbbccddeeffgghhiijjkkllmmnnooppqq");
    expect(addMirror).not.toHaveBeenCalled();
    expect(calls.some((c) => c.method === "sendMessage")).toBe(false);
  });

  it("guides the owner, accepts a token and adds the mirror", async () => {
    addMirror.mockClear();
    const { bot, calls } = harness();
    await text(bot, 5, "/mirror");
    expect(last(calls, "sendMessage").text).toContain("зеркало");
    expect(last(calls, "sendMessage").text).toContain("BotFather");

    await text(bot, 5, "987654:AAbbccddeeffgghhiijjkkllmmnnooppqq");
    expect(addMirror).toHaveBeenCalledWith("987654:AAbbccddeeffgghhiijjkkllmmnnooppqq", 5);
    expect(last(calls, "sendMessage").text).toContain("@my_mirror_bot");
  });

  it("owner can open the mirrors list; a non-owner cannot", async () => {
    const { bot, calls } = harness();
    await press(bot, 5, "mir:list");
    expect(last(calls, "editMessageText")?.text ?? last(calls, "sendMessage")?.text).toContain(
      "Зеркала",
    );
    const before = calls.length;
    await press(bot, 9, "mir:list"); // not owner
    // Only the answerCallbackQuery, no list render.
    expect(calls.slice(before).some((c) => c.method === "editMessageText")).toBe(false);
  });
});
