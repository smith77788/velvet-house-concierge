import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Bot } from "grammy";
import { freshDatabase } from "@/test-utils/fresh-db";

const URL = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL)("manager replies use the sending bot's confirmed reachability", () => {
  let db: typeof import("@/server/db");
  let crm: typeof import("@/server/crm");
  let reach: typeof import("@/server/bot-reachability");
  const calls: { bot: number; method: string; payload: Record<string, unknown>; id: number }[] = [];
  const errors = new Map<string, { error_code: number; description: string }>();
  const bots = new Map<number, Bot>();
  let update = 1,
    message = 100,
    guest = 1000;
  const ADMIN = 99;
  const person = (id: number) => ({ id, is_bot: false, first_name: "Test" });
  const chat = (id: number) => ({ id, type: "private" as const, first_name: "Test" });
  const outgoing = (id: number) =>
    calls.filter(
      (c) => c.payload.chat_id === id && ["sendMessage", "copyMessage"].includes(c.method),
    );
  const feedback = () => calls.map((c) => String(c.payload.text ?? "")).join("\n");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(URL!, "manager_bot_reach");
    process.env.BOT_TOKEN = "123:fake";
    process.env.ADMIN_IDS = String(ADMIN);
    // No real Telegram traffic is possible, including inquiry notifications.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 }),
      ),
    );
    db = await import("@/server/db");
    crm = await import("@/server/crm");
    reach = await import("@/server/bot-reachability");
    await reach.ensureBotReachability();
    const { registerRelay } = await import("./relay");
    const { registerBotApi } = await import("./bot-apis");
    for (const id of [123, 456]) {
      const bot = new Bot(`${id}:fake`, {
        botInfo: { id, username: `test_${id}`, is_bot: true, first_name: "Test" } as never,
      });
      bot.api.config.use(async (_prev, method, payload) => {
        const mid = message++;
        const p = payload as Record<string, unknown>;
        calls.push({ bot: id, method, payload: p, id: mid });
        const error = errors.get(`${id}:${p.chat_id}`);
        if (error && ["sendMessage", "copyMessage"].includes(method))
          return { ok: false, ...error } as never;
        return {
          ok: true,
          result:
            method.startsWith("send") || method === "copyMessage"
              ? { message_id: mid, chat: chat(Number(p.chat_id)) }
              : true,
        } as never;
      });
      registerRelay(bot, {
        isAdmin: (n) => n === ADMIN,
        canAnswer: (n) => n === ADMIN,
        webAppUrl: "",
      });
      bots.set(id, bot);
      registerBotApi(id, bot.api, () => `test_${id}`);
    }
  });
  beforeEach(() => {
    calls.length = 0;
    errors.clear();
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await db.sql().end();
  });

  async function fixture() {
    const user = ++guest;
    await crm.trackTelegram(person(user), "app_open");
    const clientId = (await crm.findClientIdByTg(user))!;
    const [lead] = await db.sql()<
      { id: string }[]
    >`INSERT INTO leads (name, city, client_id, tg_user_id)
      VALUES ('Test', 'moscow', ${clientId}, ${user}) RETURNING id`;
    await (
      await import("@/server/dialogs")
    ).storeMessage({ clientId, direction: "in", text: "Request" });
    return { user, clientId, leadId: lead.id };
  }
  async function press(botId: number, data: string) {
    await bots.get(botId)!.handleUpdate({
      update_id: update++,
      callback_query: {
        id: String(update),
        from: person(ADMIN),
        chat_instance: "x",
        data,
        message: { message_id: message++, date: 0, chat: chat(ADMIN), text: "Request" },
      },
    } as never);
  }
  async function reply(
    botId: number,
    f: Awaited<ReturnType<typeof fixture>>,
    mode: "manual" | "quick",
  ) {
    const firstCall = calls.length;
    await press(botId, `lead:${mode === "manual" ? "reply" : "qr"}:${f.leadId}`);
    if (mode === "quick") {
      const button = calls
        .slice(firstCall)
        .filter((c) => c.bot === botId && c.payload.chat_id === ADMIN)
        .flatMap((c) => {
          const markup = c.payload.reply_markup as
            { inline_keyboard?: Array<Array<{ callback_data?: string }>> } | undefined;
          return markup?.inline_keyboard?.flat() ?? [];
        })
        .map((b) => b.callback_data)
        .find((data) => data?.startsWith("qr:s:"));
      if (button) await press(botId, button);
    } else {
      const prompt = calls
        .filter(
          (c) =>
            c.bot === botId && (c.payload.reply_markup as { force_reply?: boolean })?.force_reply,
        )
        .at(-1);
      if (prompt)
        await bots.get(botId)!.handleUpdate({
          update_id: update++,
          message: {
            message_id: message++,
            date: 0,
            from: person(ADMIN),
            chat: chat(ADMIN),
            text: "Test reply",
            reply_to_message: { message_id: prompt.id, date: 0, chat: chat(ADMIN), text: "Reply" },
          },
        } as never);
    }
  }

  for (const botId of [123, 456])
    for (const mode of ["manual", "quick"] as const) {
      it(`${botId}/${mode}: ignores legacy marks and another bot's block`, async () => {
        const f = await fixture();
        await db.sql()`UPDATE clients SET bot_blocked_at = now() WHERE id = ${f.clientId}`;
        await reach.observeBotReachability(
          botId === 123 ? 456 : 123,
          f.user,
          "blocked",
          "telegram-api",
        );
        await reply(botId, f, mode);
        expect(outgoing(f.user)).toHaveLength(1);
        expect(outgoing(f.user)[0].bot).toBe(botId);
        expect(await reach.botBlockedAt(f.user, botId)).toBeNull();
        expect(await reach.botBlockedAt(f.user, botId === 123 ? 456 : 123)).not.toBeNull();
      });
      it(`${botId}/${mode}: stops a confirmed block before an API send`, async () => {
        const f = await fixture();
        await reach.observeBotReachability(botId, f.user, "blocked", "telegram-update");
        await reply(botId, f, mode);
        expect(outgoing(f.user)).toHaveLength(0);
        expect(feedback()).toContain("заблокировал");
      });
      for (const [code, description, text] of [
        [400, "Bad Request: chat not found", `Telegram не дал доступ к чату для @test_${botId}. Причина недоступности не подтверждена.`],
        [503, "Unavailable", "Временный сбой"],
        [403, "Forbidden: bot was blocked by the user", `Есть подтверждение блокировки @test_${botId}. Доставка через других ботов не подтверждена.`],
      ] as const)
        it(`${botId}/${mode}: classifies ${code} and preserves unanswered status`, async () => {
          const f = await fixture();
          errors.set(`${botId}:${f.user}`, { error_code: code, description });
          await reply(botId, f, mode);
          expect(outgoing(f.user)).toHaveLength(1);
          expect(feedback()).toContain(text);
          expect(feedback()).toContain("Ответ сохранён");
          expect(feedback()).not.toMatch(/не запускал|нажал\s+Start/i);
          expect(!!(await reach.botBlockedAt(f.user, botId))).toBe(code === 403);
          const [incoming] =
            await db.sql()`SELECT read_at FROM client_messages WHERE client_id = ${f.clientId} AND direction = 'in'`;
          expect(incoming.read_at).toBeNull();
          const [out] =
            await db.sql()`SELECT delivered FROM client_messages WHERE client_id = ${f.clientId} AND direction = 'out' ORDER BY id DESC`;
          expect(out.delivered).toBe(false);
          const [lead] = await db.sql()`SELECT status FROM leads WHERE id = ${f.leadId}`;
          expect(lead.status).toBe("new");
        });
    }

  for (const mode of ["manual", "quick"] as const)
    for (const [code, description] of [
      [400, "Bad Request: chat not found"],
      [403, "Forbidden: bot was blocked by the user"],
    ] as const)
      it(`${mode}: ${code} from the manager's bot goes through the bot the guest talks to`, async () => {
        const f = await fixture();
        await crm.trackTelegram(person(f.user), "bot_message", { botId: 456 });
        errors.set(`123:${f.user}`, { error_code: code, description });
        await reply(123, f, mode);
        const sent = outgoing(f.user);
        expect(sent.map((c) => c.bot)).toEqual([123, 456]);
        expect(sent[1].method).toBe("sendMessage");
        expect(feedback() + JSON.stringify(calls.map((c) => c.payload))).toContain("test_456");
        const [out] =
          await db.sql()`SELECT delivered FROM client_messages WHERE client_id = ${f.clientId} AND direction = 'out' ORDER BY id DESC`;
        expect(out.delivered).toBe(true);
      });

  it("without another bot the guest talks to, chat not found names the bot", async () => {
    const f = await fixture();
    errors.set(`123:${f.user}`, { error_code: 400, description: "Bad Request: chat not found" });
    await reply(123, f, "quick");
    expect(outgoing(f.user)).toHaveLength(1);
    expect(JSON.stringify(calls.map((c) => c.payload))).toContain("@test_123");
  });

  it("an app open or another inquiry cannot clear a confirmed block; another bot cannot clear it either", async () => {
    const f = await fixture();
    await reach.observeBotReachability(123, f.user, "blocked", "telegram-api");
    await crm.trackTelegram(person(f.user), "app_open");
    const { deliverInquiry } = await import("@/server/inquiry");
    const submitted = await deliverInquiry(
      {
        name: "Test",
        city: "moscow",
        method: "telegram",
        contact: "@test_guest",
        locale: "ru",
        notes: "Second request",
      },
      person(f.user),
    );
    expect(submitted.stored).toBe(true);
    await crm.trackTelegram(person(f.user), "bot_start", { botId: 456 });
    expect(await reach.botBlockedAt(f.user, 123)).not.toBeNull();
    await crm.trackTelegram(person(f.user), "bot_message", { botId: 123 });
    expect(await reach.botBlockedAt(f.user, 123)).toBeNull();
  });

  it("does not let an older unblock update erase a newer confirmed block", async () => {
    const f = await fixture();
    await reach.observeBotReachability(
      123,
      f.user,
      "blocked",
      "telegram-api",
      new Date("2026-12-06T12:00:10Z"),
    );
    await crm.trackTelegram(person(f.user), "bot_unblocked", {
      botId: 123,
      observedAt: new Date("2026-12-06T12:00:00Z"),
    });
    expect(await reach.botBlockedAt(f.user, 123)).not.toBeNull();
  });
});
