/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";
import { Bot } from "grammy";

// Owner-only user management: gating, finding a client and showing the card with
// block/unblock. No database — the CRM calls are mocked.

vi.mock("@/server/db", async (orig) => ({ ...(await orig<any>()), dbAvailable: () => true }));

const row = {
  id: "11111111-1111-1111-1111-111111111111",
  tg_user_id: 777,
  tg_username: "ivan",
  first_name: "Иван",
  last_name: "",
  display_name: "Иван",
  is_premium: false,
  status: "active",
  city: "Москва",
  tags: ["vip"],
  leads_total: 3,
  leads_open: 1,
  last_lead_at: "2026-11-01T00:00:00Z",
  stars_total: 500,
  member_until: null,
  last_seen_at: "2026-11-10T00:00:00Z",
  notify_status: true,
  bot_blocked_at: "2026-11-03T00:00:00Z", // legacy: no bot identity
};
const banned = { ...row, id: "22222222-2222-2222-2222-222222222222", status: "blocked" };

const setBanByClient = vi.fn(async (..._a: any[]) => ({
  ok: true,
  clientId: row.id,
  changed: true,
}));
vi.mock("@/server/client-ban", () => ({ setBanByClient }));
vi.mock("@/server/crm", async (orig) => ({
  ...(await orig<any>()),
  listClients: async ({ q }: { q: string }) => ({
    rows: q.includes("none") ? [] : [row],
    total: q.includes("none") ? 0 : 1,
  }),
  clientRowById: async (id: string) => (id === banned.id ? banned : row),
}));

const botBlockedAt = vi.fn<(_user: number, bot: number) => Promise<Date | null>>(async () => null);
vi.mock("@/server/bot-reachability", () => ({ botBlockedAt }));

process.env.ADMIN_IDS = "5";
const { registerUsers } = await import("./users");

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
  registerUsers(bot, { webAppUrl: "https://app.example" });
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
const last = (calls: any[], method: string) =>
  calls.filter((c) => c.method === method).at(-1)?.payload;

describe("owner user management", () => {
  it("ignores /user from non-owners", async () => {
    const { bot, calls, fallthrough } = harness();
    await text(bot, 9, "/user ivan");
    expect(calls.some((c) => c.method === "sendMessage")).toBe(false);
    expect(fallthrough).toHaveBeenCalled();
  });

  it("shows a card with a block action for the owner", async () => {
    const { bot, calls } = harness();
    await text(bot, 5, "/user ivan");
    const card = last(calls, "sendMessage");
    expect(card.text).toContain("Иван");
    expect(card.text).toContain("Заявки: 3");
    const data = card.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
    expect(data).toContain(`usr:ban:${row.id}`);
  });

  it("does not treat an old unscoped timestamp as a confirmed block", async () => {
    const { bot, calls } = harness();
    await text(bot, 5, "/user ivan");
    const card = last(calls, "sendMessage");
    expect(card.text).not.toContain("Заблокировал бота");
    expect(card.text).toContain("Блокировка этого бота не подтверждена");
    expect(botBlockedAt).toHaveBeenLastCalledWith(777, 1);
  });

  it("uses only a block confirmed for the bot showing the card", async () => {
    botBlockedAt.mockResolvedValueOnce(new Date("2026-12-01T00:00:00Z"));
    const { bot, calls } = harness();
    await press(bot, 5, `usr:card:${row.id}`);
    const card = last(calls, "sendMessage");
    expect(card.text).toContain("Заблокировал бота");
    expect(card.text).toMatch(/01 дек/);
    expect(botBlockedAt).toHaveBeenLastCalledWith(777, 1);
  });

  it("blocks a user and redraws the card as unblockable", async () => {
    const { bot, calls } = harness();
    await press(bot, 5, `usr:ban:${banned.id}`);
    expect(setBanByClient).toHaveBeenCalledWith(
      banned.id,
      true,
      expect.objectContaining({ id: 5 }),
    );
    const edit = last(calls, "editMessageText");
    expect(edit.text).toContain("заблокирован");
    const data = edit.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
    expect(data).toContain(`usr:unban:${banned.id}`);
  });

  it("says when nobody matches", async () => {
    const { bot, calls } = harness();
    await text(bot, 5, "/user nonexistent");
    expect(last(calls, "sendMessage").text).toContain("Никого не нашёл");
  });
});
