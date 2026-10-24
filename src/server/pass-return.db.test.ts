import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Api } from "grammy";
import { freshDatabase } from "@/test-utils/fresh-db";

// Bringing back people who left, against a real Postgres: who the bot may
// write to, the anchor, the soft-exit note with a personal seat and its
// reason, finding who is gone, returning them (bot and manager), and a
// return through the seat being counted.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("bringing back those who left (real DB)", () => {
  let sql: typeof import("./db").sql;
  let pass: typeof import("./pass");
  let m: typeof import("./pass-return");
  const sent: Array<{ chatId: number; text: string; other?: unknown }> = [];
  // Who is in the home chat (-100700) right now, by Telegram's word.
  const members = new Set<number>([300001]);
  let seq = 0;
  const api = {
    getChat: vi.fn(async (ref: string | number) =>
      ref === "@chat" || ref === -100700
        ? { id: -100700, type: "supergroup", title: "Чат" }
        : ref === "@club" || ref === -100500
          ? { id: -100500, type: "channel", title: "Клуб" }
          : Promise.reject(new Error("chat not found")),
    ),
    getMe: vi.fn(async () => ({ id: 42 })),
    getChatMember: vi.fn(async (chatId: number, userId: number) => {
      if (userId === 42) return { status: "administrator", can_invite_users: true };
      if (chatId === -100700 && members.has(userId)) return { status: "member" };
      return { status: "left" };
    }),
    createChatInviteLink: vi.fn(async (_chatId: number, o: { member_limit?: number }) => ({
      invite_link: `https://t.me/+${o.member_limit ? "seat" : "inv"}${++seq}`,
    })),
    sendMessage: vi.fn(async (chatId: number, text: string, other?: unknown) => {
      sent.push({ chatId, text, other });
      if (chatId === 300009) throw new Error("Forbidden: bot was blocked by the user");
      return { message_id: 1 };
    }),
    editMessageText: vi.fn(async () => true),
    pinChatMessage: vi.fn(async () => true),
  } as unknown as Api;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "pass_return");
    process.env.BOT_TOKEN = "";
    ({ sql } = await import("./db"));
    pass = await import("./pass");
    m = await import("./pass-return");
    await m.ensureReturnSchema();
    const s = sql();
    // 300002 and 300009 opened the bot once; 300003 never did but has a username.
    await s`INSERT INTO clients (tg_user_id, display_name, first_name, bot_started_at)
      VALUES (300002, 'Борис', 'Борис', now() - interval '90 days'),
             (300009, 'Глеб', 'Глеб', now() - interval '90 days')`;
    await pass.addList({
      title: "Чат",
      basis: pass.DEFAULT_BASIS,
      text: "300001\n300002\n300003\n300004\n300009",
      actor: "owner",
    });
    await s`UPDATE pass_members SET username = 'viktor_v' WHERE tg_user_id = 300003`;
    await pass.addResource(api, "@club", "owner");
    await pass.publishShowcase(api, "@chat");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("the bot may write only to those who pressed Start, and never after «Не писать мне»", async () => {
    expect(await m.canWrite(300002)).toBe(true);
    expect(await m.canWrite(300003)).toBe(false);
    await pass.setQuiet(300002);
    expect(await m.canWrite(300002)).toBe(false);
    await sql()`DELETE FROM pass_quiet WHERE tg_user_id = 300002`;
  });

  it("anchor: Start from the welcome makes the person reachable and subscribes their city", async () => {
    expect(await m.canWrite(300004)).toBe(false);
    const r = await m.anchor(300004, "moscow");
    expect(r.ruIn).toBe("в Москве");
    expect(await m.canWrite(300004)).toBe(true);
    const [a] = await sql()<{ city: string }[]>`
      SELECT city FROM profile_alerts WHERE tg_user_id = 300004`;
    expect(a.city).toBe("moscow");
    expect(m.anchorLink("TrumpBot", "moscow")).toBe("https://t.me/TrumpBot?start=pa_moscow");
  });

  it("soft exit: one note with a personal seat, a reason, and only once a month", async () => {
    sent.length = 0;
    expect(
      await m.noteExit(api, { id: -100700, title: "Чат" }, { id: 300002, first_name: "Борис" }),
    ).toBe("sent");
    expect(sent[0].text).toContain("Борис, вы вышли из «Чат»");
    expect(sent[0].text).toContain("только для вас");
    const seatId = /pass_why:(\d+):noise/.exec(JSON.stringify(sent[0].other))![1];
    expect(await m.exitReason(seatId, 300002, "noise")).toContain("Без звука");
    expect(await m.exitReason(seatId, 999, "noise")).toBeNull();
    expect(await m.noteExit(api, { id: -100700 }, { id: 300002 })).toBe("skipped");
    // Nobody the bot may not write to gets a note.
    expect(await m.noteExit(api, { id: -100700 }, { id: 300003 })).toBe("skipped");
    // A chat that is not ours is none of our business.
    expect(await m.noteExit(api, { id: -1001 }, { id: 300004 })).toBe("skipped");
  });

  it("a return through the personal seat is counted", async () => {
    const [seat] = await sql()<{ invite_link: string }[]>`
      SELECT invite_link FROM pass_seats WHERE tg_user_id = 300002 AND kind = 'exit'`;
    expect(await m.noteJoin(-100700, 300002, seat.invite_link)).toBe(true);
    const r = await m.returnReport();
    expect(r.exits).toMatchObject({ notes: 1, returned: 1 });
    expect(r.exits.reasons[0]).toEqual({ reason: "Слишком много сообщений", n: 1 });
  });

  it("finds who is gone from the chat and every resource, and who can be reached", async () => {
    expect(await m.startScan(api, { pauseMs: 0 })).toBe(true);
    await m.scanDone();
    const r = await m.returnReport();
    // 300001 is still in the chat; the other four are in nothing.
    expect(r.scan).toMatchObject({ running: false, total: 5, checked: 5, gone: 4 });
    expect(r.gone).toMatchObject({ total: 4, reachable: 3, byUsername: 1, unreachable: 0 });
  });

  it("the bot brings back those it may write to, once, with a one-time seat", async () => {
    sent.length = 0;
    const r = await m.sendReturns(api, "owner", { pauseMs: 0 });
    expect(r).toMatchObject({ sent: 2, failed: 1, left: 0 });
    const note = sent.find((x) => x.chatId === 300004)!;
    expect(note.text).toContain("место за вами мы сохранили");
    expect(JSON.stringify(note.other)).toContain("https://t.me/+seat");
    // The one who blocked the bot is marked and never tried again.
    const [g] = await sql()<{ reachable: boolean }[]>`
      SELECT reachable FROM pass_gone WHERE tg_user_id = 300009`;
    expect(g.reachable).toBe(false);
    expect((await m.sendReturns(api, "owner", { pauseMs: 0 })).sent).toBe(0);
  });

  it("a manager gets the rest with @username: ready text, personal seat, «нет» ends it", async () => {
    const q = await m.manualReturns(api, { key: "7", firstName: "Анна" });
    expect(q.items).toHaveLength(1);
    const it0 = q.items[0];
    expect(it0.username).toBe("viktor_v");
    expect(it0.text).toContain("Это Анна из Trump Curves.");
    expect(it0.text).toMatch(/https:\/\/t\.me\/\+seat\d+/);
    expect(it0.chatUrl).toContain("https://t.me/viktor_v?text=");
    expect(await m.markManual(it0.seatId, "declined")).toBe(true);
    const again = await m.manualReturns(api, { key: "7", firstName: "Анна" });
    expect(again.items).toHaveLength(0);
  });
});
