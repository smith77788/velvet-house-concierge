import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Api } from "grammy";
import { freshDatabase } from "@/test-utils/fresh-db";

// «Пропуск по списку» against a real Postgres: a list, a resource, people on
// the list let in at once with a welcome, others held for a manager, leaving
// counted, «Не писать мне» honoured, and the results.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("pass by list (real DB)", () => {
  let sql: typeof import("./db").sql;
  let m: typeof import("./pass");
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const api = {
    getChat: vi.fn(async (ref: string | number) =>
      ref === "@club" || ref === -100500
        ? { id: -100500, type: "channel", title: "Клуб" }
        : ref === "@news"
          ? { id: -100600, type: "channel", title: "Анонсы" }
          : ref === "@chat"
            ? { id: -100700, type: "supergroup", title: "Чат" }
            : Promise.reject(new Error("chat not found")),
    ),
    getMe: vi.fn(async () => ({ id: 42 })),
    getChatMember: vi.fn(async () => ({ status: "administrator", can_invite_users: true })),
    createChatInviteLink: vi.fn(async (chatId: number) => ({
      invite_link: `https://t.me/+inv${Math.abs(chatId)}`,
    })),
    sendMessage: vi.fn(async (chatId: number, text: string, other: unknown) => {
      calls.push({ method: "sendMessage", body: { chatId, text, other } });
      return { message_id: 77 };
    }),
    editMessageText: vi.fn(async () => {
      calls.push({ method: "editMessageText", body: {} });
      return true;
    }),
    pinChatMessage: vi.fn(async () => true),
    approveChatJoinRequest: vi.fn(async (chatId: number, userId: number) => {
      calls.push({ method: "approve", body: { chatId, userId } });
      return true;
    }),
    declineChatJoinRequest: vi.fn(async () => true),
  } as unknown as Api;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "pass");
    process.env.BOT_TOKEN = "";
    ({ sql } = await import("./db"));
    m = await import("./pass");
    await m.ensurePassSchema();
    await sql()`INSERT INTO clients (tg_user_id, display_name, phones)
      VALUES (900100, 'Из базы', '{"+79990001122"}')`;
  });

  afterAll(async () => {
    await sql().end();
  });

  it("needs a stated basis and at least one Telegram person", async () => {
    await expect(
      m.addList({ title: "x", basis: "да", text: "123456", actor: "owner" }),
    ).rejects.toThrow(/согласие/);
    await expect(
      m.addList({ title: "x", basis: m.DEFAULT_BASIS, text: "привет мир", actor: "owner" }),
    ).rejects.toThrow(/Telegram ID/);
  });

  it("stores a list, finding phones already tied to Telegram in the base", async () => {
    const r = await m.addList({
      title: "Чат",
      basis: m.DEFAULT_BASIS,
      text: "100001\n@vip_guest\n+7 999 000-11-22\n+7 999 999-99-99",
      actor: "owner",
    });
    expect(r).toMatchObject({ added: 3, byPhoneOrEmail: 1, unmatched: 1 });
  });

  it("connects resources and posts one pinned showcase, then edits it", async () => {
    await expect(m.addResource(api, "@nope", "owner")).rejects.toThrow(/не видит/);
    const club = await m.addResource(api, "@club", "owner");
    expect(club).toMatchObject({ title: "Клуб", inviteLink: "https://t.me/+inv100500" });
    await m.addResource(api, "@news", "owner");
    const first = await m.publishShowcase(api, "@chat");
    expect(first.updated).toBe(false);
    const again = await m.publishShowcase(api, "@chat");
    expect(again.updated).toBe(true);
  });

  it("lets someone on the list in at once, welcomes them first and offers the rest", async () => {
    calls.length = 0;
    const out = await m.handleJoinRequest(api, {
      chat: { id: -100500 },
      from: { id: 100001, first_name: "Андрей", language_code: "ru" },
      user_chat_id: 100001,
    });
    expect(out).toBe("approved");
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "approve"]);
    expect(String(calls[0].body.text)).toContain("«Клуб»");
    expect(JSON.stringify(calls[0].body.other)).toContain("Анонсы");
  });

  it("recognises a username from the list and the base's phone match", async () => {
    expect(
      await m.handleJoinRequest(api, {
        chat: { id: -100500 },
        from: { id: 100002, username: "VIP_Guest", first_name: "Вип" },
      }),
    ).toBe("approved");
    expect(
      await m.handleJoinRequest(api, {
        chat: { id: -100500 },
        from: { id: 900100, first_name: "База" },
      }),
    ).toBe("approved");
  });

  it("holds a stranger for a manager, who can let them in", async () => {
    calls.length = 0;
    expect(await m.handleJoinRequest(api, { chat: { id: -100500 }, from: { id: 555555 } })).toBe(
      "held",
    );
    expect(calls.find((c) => c.method === "approve")).toBeUndefined();
    const club = (await m.listResources()).find((r) => r.title === "Клуб")!;
    expect(await m.decideHeld(api, club.id, 555555, true, "@manager")).toBe("done");
  });

  it("ignores requests to chats that are not resources", async () => {
    expect(await m.handleJoinRequest(api, { chat: { id: -1009 }, from: { id: 100001 } })).toBe(
      "ignored",
    );
  });

  it("«Не писать мне» stops the welcome but not the entry", async () => {
    await m.setQuiet(100001);
    calls.length = 0;
    expect(await m.handleJoinRequest(api, { chat: { id: -100600 }, from: { id: 100001 } })).toBe(
      "approved",
    );
    expect(calls.map((c) => c.method)).toEqual(["approve"]);
  });

  it("counts who came, stayed and left", async () => {
    expect(await m.noteLeft(-100500, 100002)).toBe(true);
    expect(await m.noteLeft(-100500, 777)).toBe(false);
    const r = await m.passReport();
    const club = r.resources.find((x) => x.title === "Клуб")!;
    expect(club).toMatchObject({ byList: 3, byManager: 1, left: 1, stayed: 3, waiting: 0 });
    expect(r.lists[0]).toMatchObject({ total: 3, came: 3 });
    expect(r.quiet).toBe(1);
    expect(m.reportText(r)).toContain("пришли 3 из 3");
  });
});
