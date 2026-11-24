/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, test, vi } from "vitest";
import { Bot } from "grammy";

// A deploy restarts the process and wipes in-memory drafts. The preview card's
// buttons must keep working: drafts are mirrored to (here: a fake) DB table.

const stored = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/server/intake-drafts", () => ({
  saveIntakeDraft: async (id: string, data: unknown) => {
    stored.set(id, JSON.parse(JSON.stringify(data)));
  },
  loadIntakeDraft: async (id: string) => stored.get(id) ?? null,
  deleteIntakeDraft: async (id: string) => {
    stored.delete(id);
  },
}));

const chat = { id: 5, type: "private", first_name: "A" };
const admin = { id: 5, is_bot: false, first_name: "A" };

async function freshBot() {
  vi.resetModules();
  const { registerProfileIntake } = await import("@/bot/intake");
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "b", username: "b" } as any,
  });
  const calls: { method: string; payload: any }[] = [];
  let mid = 100;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: method.startsWith("send") ? { message_id: ++mid } : true } as any;
  });
  registerProfileIntake(bot, { isAdmin: (id) => id === 5, webAppUrl: "" });
  let uid = 1;
  const send = (text: string) =>
    bot.handleUpdate({
      update_id: uid++,
      message: { message_id: uid, date: 0, chat, from: admin, text },
    } as any);
  const press = (data: string) =>
    bot.handleUpdate({
      update_id: uid++,
      callback_query: {
        id: "q",
        from: admin,
        chat_instance: "c",
        data,
        message: { message_id: 101, date: 0, chat },
      },
    } as any);
  return { calls, send, press };
}

describe("intake drafts survive a restart", () => {
  test("buttons on a card sent before the restart still work", async () => {
    const before = await freshBot();
    await before.send("Имя: Ева\nВозраст: 25\nГород: Казань\nОписание: Спокойная и внимательная.");
    const card = before.calls.find((c) => c.method === "sendMessage")!.payload;
    const draftId = card.reply_markup.inline_keyboard[0][0].callback_data.split(":")[1];
    await new Promise((r) => setTimeout(r, 0));
    expect(stored.has(draftId)).toBe(true);

    // New process: nothing in memory.
    const after = await freshBot();
    await after.press(`pf:${draftId}:edit`);
    const answers = after.calls.filter((c) => c.method === "answerCallbackQuery");
    expect(answers.some((a) => String(a.payload.text ?? "").includes("устарел"))).toBe(false);
    const edited = after.calls.find((c) => c.method === "editMessageText")!.payload;
    expect(edited.text).toContain("Ева");

    await after.press(`pf:${draftId}:cancel`);
    await new Promise((r) => setTimeout(r, 0));
    expect(stored.has(draftId)).toBe(false);
  }, 10_000);
});
