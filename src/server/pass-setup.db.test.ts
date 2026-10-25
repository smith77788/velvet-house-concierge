import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Api } from "grammy";
import { freshDatabase } from "@/test-utils/fresh-db";

// Zero setup and money, against a real Postgres: the bot made an admin
// offers the owner a card, the card's answers make a resource, a premiere or
// the showcase, losing admin rights switches a resource off, and the report
// counts requests and paid access of those who came.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("pass zero setup and money (real DB)", () => {
  let sql: typeof import("./db").sql;
  let m: typeof import("./pass");
  const sent: Array<{ chatId: number; text: string; other?: unknown }> = [];
  const chats: Record<number, { id: number; type: string; title: string }> = {
    [-100500]: { id: -100500, type: "channel", title: "Клуб" },
    [-100600]: { id: -100600, type: "channel", title: "Дубай" },
    [-100700]: { id: -100700, type: "supergroup", title: "Чат" },
  };
  const api = {
    getChat: vi.fn(
      async (ref: string | number) =>
        chats[Number(ref)] ?? Promise.reject(new Error("chat not found")),
    ),
    getMe: vi.fn(async () => ({ id: 42 })),
    getChatMember: vi.fn(async () => ({ status: "administrator", can_invite_users: true })),
    createChatInviteLink: vi.fn(async (chatId: number) => ({
      invite_link: `https://t.me/+inv${Math.abs(chatId)}`,
    })),
    sendMessage: vi.fn(async (chatId: number, text: string, other?: unknown) => {
      sent.push({ chatId, text, other });
      return { message_id: 5 };
    }),
    editMessageText: vi.fn(async () => true),
    pinChatMessage: vi.fn(async () => true),
    approveChatJoinRequest: vi.fn(async () => true),
  } as unknown as Api;
  const admin = { status: "administrator", can_invite_users: true };
  const left = { status: "left" };
  const owner = { id: 777, username: "boss" };

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "pass_setup");
    process.env.BOT_TOKEN = "";
    process.env.ADMIN_IDS = "777";
    ({ sql } = await import("./db"));
    m = await import("./pass");
    await m.ensurePassSchema();
  });

  afterAll(async () => {
    await sql().end();
  });

  it("made an admin, the bot sends the owner a card with what it can do there", async () => {
    sent.length = 0;
    expect(await m.botMembershipChanged(api, chats[-100700], left, admin, owner)).toBe("offered");
    const card = sent.find((x) => x.chatId === 777)!;
    expect(card.text).toContain("Бот стал администратором в «Чат»");
    const data = JSON.stringify(card.other);
    expect(data).toContain("pass_setup:res:-100700");
    expect(data).toContain("pass_setup:home:-100700");
    // A channel cannot hold the showcase; no invite right means no resource buttons.
    sent.length = 0;
    await m.botMembershipChanged(api, chats[-100600], left, { status: "administrator" }, owner);
    const ch = JSON.stringify(sent[0].other);
    expect(ch).not.toContain("pass_setup:home");
    expect(ch).not.toContain("pass_setup:res");
    expect(sent[0].text).toContain("Добавлять участников");
    // Private chats and a mere member status are none of this.
    expect(await m.botMembershipChanged(api, { id: 5, type: "private" }, left, admin, owner)).toBe(
      "ignored",
    );
    expect(
      await m.botMembershipChanged(api, chats[-100500], left, { status: "member" }, owner),
    ).toBe("ignored");
  });

  it("the card's answers make a resource, a premiere and the showcase", async () => {
    expect(await m.applySetup(api, "res", -100500, "@boss")).toContain("«Клуб» подключён");
    expect(await m.applySetup(api, "wave", -100600, "@boss")).toContain(
      `при ${m.SETUP_QUORUM} записавшихся`,
    );
    expect(await m.applySetup(api, "home", -100700, "@boss")).toContain("Витрина опубликована");
    expect(await m.applySetup(api, "no", -100700, "@boss")).toContain("не трогает");
    const res = await m.listResources();
    expect(res.map((r) => [r.title, r.quorum])).toEqual([
      ["Клуб", null],
      ["Дубай", m.SETUP_QUORUM],
    ]);
    // Known chats do not get the card again.
    expect(await m.botMembershipChanged(api, chats[-100500], left, admin, owner)).toBe("ignored");
  });

  it("losing admin rights switches the resource off and tells the owner", async () => {
    sent.length = 0;
    expect(await m.botMembershipChanged(api, chats[-100500], admin, left, owner)).toBe(
      "switched_off",
    );
    expect((await m.listResources(true)).map((r) => r.title)).toEqual(["Дубай"]);
    expect(sent.find((x) => x.chatId === 777)!.text).toContain("Ресурс выключен");
  });

  it("counts requests and paid access of those let in, only after they came", async () => {
    await m.addList({ title: "Чат", basis: m.DEFAULT_BASIS, text: "400001\n400002", actor: "o" });
    await m.applySetup(api, "res", -100500, "@boss");
    await m.handleJoinRequest(api, { chat: { id: -100500 }, from: { id: 400001 } });
    await m.handleJoinRequest(api, { chat: { id: -100500 }, from: { id: 400002 } });
    const s = sql();
    // 400001: a request before entering (not ours) and one after; 400002: none.
    await s`INSERT INTO leads (tg_user_id, name, contact, created_at)
      VALUES (400001, 'А', '@a', now() - interval '1 day'), (400001, 'А', '@a', now() + interval '1 minute')`;
    const r = await m.passReport();
    expect(r.money).toEqual({ people: 2, requests: 1, paid: 0 });
    expect(m.reportText(r)).toContain("Из 2 вошедших оставили заявку: 1 (50%)");
  });
});
