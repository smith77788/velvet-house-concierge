import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// The concierge relay against a real Postgres, with the Telegram API faked:
// a guest's corrected message reaches the managers, and "allow a private
// chat" sends the guest one invitation in their language.

const DB = process.env.TEST_DATABASE_URL;

type Call = { method: string; payload: Record<string, unknown>; id: number };

describe.skipIf(!DB)("concierge relay (real DB)", () => {
  const ADMIN = 1;
  const GUEST = 5000;
  const calls: Call[] = [];
  let bot: import("grammy").Bot;
  let upd = 1;
  let msgId = 100;
  let progressFailure: { recipient: number; reason: unknown } | null = null;
  let relayRefusal: { marker: string; description: string } | null = null;
  let remainingInviteRights: number | null = null;

  let copyFailure: { recipient: number; code: number; description: string } | null = null;

  let inviteFailure: { recipient: number; errorCode?: number; description: string } | null = null;
  let holdInvite: { recipient: number; wait: Promise<void> } | null = null;
  let timeoutInvite: { recipient: number; signal?: Pick<AbortSignal, "aborted"> } | null = null;

  const to = (chat: number) => calls.filter((c) => c.payload.chat_id === chat);
  const sent = (chat: number) =>
    to(chat)
      .filter((c) => c.method === "sendMessage")
      .map((c) => String(c.payload.text ?? ""));
  const user = (id: number, lang = "en") => ({
    id,
    is_bot: false,
    first_name: `u${id}`,
    username: id === ADMIN ? undefined : `u${id}`,
    language_code: lang,
  });
  const chat = (id: number) => ({ id, type: "private" as const, first_name: `u${id}` });

  async function text(from: number, t: string, messageId = msgId++) {
    await bot.handleUpdate({
      update_id: upd++,
      message: { message_id: messageId, date: 0, chat: chat(from), from: user(from), text: t },
    } as never);
    return messageId;
  }
  async function edit(from: number, messageId: number, t: string) {
    await bot.handleUpdate({
      update_id: upd++,
      edited_message: {
        message_id: messageId,
        date: 0,
        edit_date: 1,
        chat: chat(from),
        from: user(from),
        text: t,
      },
    } as never);
  }
  async function press(from: number, data: string) {
    await bot.handleUpdate({
      update_id: upd++,
      callback_query: {
        id: String(upd),
        from: user(from, "ru"),
        chat_instance: "x",
        data,
        message: { message_id: msgId++, date: 0, chat: chat(from), text: "card" },
      },
    } as never);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(DB!, "relay");
    process.env.ADMIN_IDS = String(ADMIN);
    process.env.BOT_TOKEN = "123:fake";
    const { Bot } = await import("grammy");
    const { registerRelay } = await import("./relay");
    bot = new Bot("123:fake", {
      botInfo: {
        id: 99,
        is_bot: true,
        first_name: "Bot",
        username: "test_bot",
        can_join_groups: false,
        can_read_all_group_messages: false,
        supports_inline_queries: false,
        can_connect_to_business: false,
        has_main_web_app: false,
      } as never,
    });
    bot.api.config.use(async (_prev, method, payload, signal) => {
      const id = msgId++;
      const data = payload as Record<string, unknown>;
      calls.push({ method, payload: data, id });
      if (
        relayRefusal && method === "sendMessage" && data.chat_id === ADMIN &&
        String(data.text).includes(relayRefusal.marker)
      ) {
        return { ok: false, error_code: 400, description: relayRefusal.description } as never;
      }
      if (copyFailure && method === "copyMessage" && data.chat_id === copyFailure.recipient) {
        return {
          ok: false,
          error_code: copyFailure.code,
          description: copyFailure.description,
        } as never;
      }
      if (
        holdInvite &&
        method === "sendMessage" &&
        data.chat_id === holdInvite.recipient &&
        String(data.text).includes("private chat")
      ) {
        const wait = holdInvite.wait;
        holdInvite = null;
        await wait;
      }
      if (
        timeoutInvite &&
        method === "sendMessage" &&
        data.chat_id === timeoutInvite.recipient &&
        String(data.text).includes("private chat")
      ) {
        timeoutInvite.signal = signal;
        if (!signal) throw new Error("Fixture expected an abort signal");
        await new Promise<never>((_resolve, reject) => {
          const fail = () => reject(new Error("Synthetic unanswered transport"));
          if (signal.aborted) fail();
          else signal.addEventListener("abort", fail, { once: true });
        });
      }
      if (
        inviteFailure &&
        method === "sendMessage" &&
        data.chat_id === inviteFailure.recipient &&
        String(data.text).includes("private chat")
      ) {
        if (!inviteFailure.errorCode) throw undefined;
        return {
          ok: false,
          error_code: inviteFailure.errorCode,
          description: inviteFailure.description,
        } as never;
      }
      const result =
        method.startsWith("send") || method === "copyMessage"
          ? { message_id: id, date: 0, chat: { id: 0, type: "private" } }
          : true;
      return { ok: true, result } as never;
    });
    bot.use(async (ctx, next) => {
      if (progressFailure && ctx.from?.id === progressFailure.recipient) {
        const failure = progressFailure;
        progressFailure = null;
        // Only the short guest progress reply fails. Managers' deliveries
        // still use the local fake Telegram transformer.
        const reply = ctx.reply.bind(ctx);
        let first = true;
        ctx.reply = ((...args: Parameters<typeof ctx.reply>) => {
          if (!first) return reply(...args);
          first = false;
          return Promise.reject(failure.reason);
        }) as typeof ctx.reply;
      }
      await next();
    });
    registerRelay(bot, {
      isAdmin: (id) => id === ADMIN,
      canAnswer: (id) =>
        id === ADMIN && (remainingInviteRights === null || remainingInviteRights-- > 0),
      webAppUrl: "",
    });
  });

  afterAll(async () => {
    const { closeDb } = await import("@/server/db");
    await closeDb();
  });

  it("a corrected message reaches the managers, and a Reply to it answers the guest", async () => {
    const original = await text(GUEST, "Tomorrow at 8 pm, please");
    await vi.waitFor(() => expect(sent(ADMIN).join("\n")).toMatch(/Tomorrow at 8 pm/));
    await edit(GUEST, original, "Tomorrow at 9 pm, please");
    await vi.waitFor(() => expect(sent(ADMIN).at(-1)).toMatch(/✏️.*\n\nTomorrow at 9 pm/s));
    // The managers' Reply to the correction card goes to the guest.
    const card = to(ADMIN)
      .filter((c) => c.method === "sendMessage")
      .at(-1)!;
    const { clientForRelay } = await import("@/server/dialogs");
    await vi.waitFor(async () =>
      expect(Number((await clientForRelay(ADMIN, card.id))?.tg_user_id)).toBe(GUEST),
    );
    // The archive keeps the new wording.
    const { sql } = await import("@/server/db");
    const rows = await sql()<{ text: string }[]>`
      SELECT text FROM client_messages WHERE direction = 'in' ORDER BY id`;
    expect(rows.map((r) => r.text)).toEqual([
      "Tomorrow at 8 pm, please",
      "✏️ Исправлено: Tomorrow at 9 pm, please",
    ]);

    const replyText = "Да, сейчас уточню и вернусь к вам.";
    const { ensureBotReachability } = await import("@/server/bot-reachability");
    await ensureBotReachability();
    await sql().begin(async (tx) => {
      // Reads are still allowed; only the ancillary observation must wait.
      await tx`LOCK TABLE bot_chat_reachability IN SHARE MODE`;
      await bot.handleUpdate({
        update_id: upd++,
        message: {
          message_id: msgId++,
          date: 0,
          chat: chat(ADMIN),
          from: user(ADMIN),
          text: replyText,
          reply_to_message: {
            message_id: card.id,
            date: 0,
            chat: chat(ADMIN),
            from: user(ADMIN),
            text: String(card.payload.text ?? ""),
          },
        },
      } as never);
      const copies = to(GUEST).filter((c) => c.method === "copyMessage");
      expect(copies).toHaveLength(1);
      const [outbound] = await tx`SELECT delivered, tg_message_id FROM client_messages
        WHERE direction = 'out' AND text = ${replyText}`;
      expect(outbound?.delivered).toBe(true);
      expect(Number(outbound?.tg_message_id)).toBe(copies[0].id);
    });
    await vi.waitFor(async () => {
      const [observation] = await sql()`SELECT state, source FROM bot_chat_reachability
        WHERE bot_id = 99 AND tg_user_id = ${GUEST}`;
      expect(observation).toMatchObject({ state: "active", source: "telegram-api" });
    });
  }, 12_000);

  it.each([
    [
      6501,
      403,
      "Forbidden: bot was blocked by the user",
      "Есть подтверждение блокировки @test_bot.",
    ],
    [6502, 400, "Bad Request: chat not found", "Причина недоступности не подтверждена."],
  ] as const)(
    "manager sees only evidenced refusal for synthetic guest %i",
    async (guest, code, description, expected) => {
      const request = `Synthetic guest message ${guest}`;
      const reply = `Synthetic manager reply ${guest}`;
      await text(guest, request);
      const { clientForRelay } = await import("@/server/dialogs");
      const { observeBotReachability, otherActiveBots } = await import("@/server/bot-reachability");
      const { findClientIdByTg } = await import("@/server/crm");
      const { sql } = await import("@/server/db");
      const clientId = (await findClientIdByTg(guest))!;
      // A known active chat on an alternate bot doesn't mean its adapter is loaded.
      await observeBotReachability(9090, guest, "active", "synthetic-inbound");
      expect(await otherActiveBots(guest, 99)).toEqual([9090]);
      let card: Call | undefined;
      await vi.waitFor(async () => {
        card = to(ADMIN).find(
          (c) => c.method === "sendMessage" && String(c.payload.text).includes(request),
        );
        expect(card).toBeDefined();
        expect((await clientForRelay(ADMIN, card!.id))?.id).toBe(clientId);
      });
      const before = calls.length;
      copyFailure = { recipient: guest, code, description: description + " RAW_PROVIDER_SENTINEL" };
      try {
        await bot.handleUpdate({
          update_id: upd++,
          message: {
            message_id: msgId++,
            date: 0,
            chat: chat(ADMIN),
            from: user(ADMIN),
            text: reply,
            reply_to_message: { message_id: card!.id, date: 0, chat: chat(ADMIN), text: request },
          },
        } as never);
      } finally {
        copyFailure = null;
      }
      const effects = calls.slice(before);
      const delivery = effects.filter(
        (c) =>
          c.payload.chat_id === guest && (c.method === "copyMessage" || c.payload.text === reply),
      );
      expect(delivery.map((c) => c.method)).toEqual(["copyMessage"]);
      const notice = String(
        effects.find(
          (c) =>
            c.method === "sendMessage" &&
            c.payload.chat_id === ADMIN &&
            String(c.payload.text).includes("Ответ сохранён"),
        )?.payload.text,
      );
      expect(notice).toContain(expected);
      expect(notice).toContain("Ответ сохранён");
      expect(notice).not.toMatch(/не запускал|не нажимал|RAW_PROVIDER_SENTINEL/);
      const rows = await sql()`SELECT delivered, tg_message_id FROM client_messages
      WHERE client_id = ${clientId} AND direction = 'out' AND text = ${reply}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ delivered: false, tg_message_id: null });
      expect(await otherActiveBots(guest, 99)).toEqual([9090]);
    },
  );

  it("an edit of a message the concierge never got is not passed on", async () => {
    const before = sent(ADMIN).length;
    await edit(GUEST, 99_999, "something else");
    await new Promise((r) => setTimeout(r, 50));
    expect(sent(ADMIN).length).toBe(before);
  });

  it("a private-chat invitation goes once, in the guest's language, with a tappable link", async () => {
    const { findClientIdByTg } = await import("@/server/crm");
    const clientId = (await findClientIdByTg(GUEST))!;
    await press(ADMIN, `dlg:allow:${clientId}`);
    const invites = () => sent(GUEST).filter((t) => /private chat/.test(t));
    expect(invites()).toHaveLength(1);
    // The manager has no username: a mention link, not plain "tg://" text.
    const invite = to(GUEST).find((c) => /private chat/.test(String(c.payload.text)))!;
    expect(invite.payload.parse_mode).toBe("HTML");
    expect(String(invite.payload.text)).toContain(`<a href="tg://user?id=${ADMIN}">`);
    // A second tap (or another manager) doesn't send it again.
    await press(ADMIN, `dlg:allow:${clientId}`);
    expect(invites()).toHaveLength(1);
    const toasts = calls
      .filter((c) => c.method === "answerCallbackQuery")
      .map((c) => String(c.payload.text ?? ""));
    expect(toasts.at(-1)).toMatch(/уже разрешён/);
    const { sql } = await import("@/server/db");
    const { directChatInvite } = await import("./relay");
    const invitation = directChatInvite("en", `u${ADMIN}`, undefined, ADMIN).plain;
    const [stored] = await sql()`SELECT count(*)::int AS count FROM client_messages
      WHERE client_id = ${clientId} AND direction = 'out' AND text = ${invitation}`;
    expect(stored.count).toBe(1);
  });

  it("two pending invitations to one guest produce just one send and one archived receipt", async () => {
    const recipient = 6401;
    const other = 6402;
    await text(recipient, "Synthetic primary chat");
    await text(other, "Synthetic unrelated chat");
    const { findClientIdByTg } = await import("@/server/crm");
    const { directChatInvite } = await import("./relay");
    const { sql } = await import("@/server/db");
    const clientId = (await findClientIdByTg(recipient))!;
    const otherId = (await findClientIdByTg(other))!;
    const invites = (guest: number) => sent(guest).filter((t) => /private chat/.test(t));
    let release!: () => void;
    holdInvite = {
      recipient,
      wait: new Promise<void>((done) => {
        release = done;
      }),
    };
    const first = press(ADMIN, `dlg:allow:${clientId}`);
    try {
      await vi.waitFor(() => expect(invites(recipient)).toHaveLength(1));
      const [lock] = await sql()`SELECT pg_try_advisory_xact_lock(hashtextextended(
        ${`direct-invite:${clientId}`}, 173)) AS acquired`;
      expect(lock.acquired).toBe(false);
      const before = calls.length;
      await press(ADMIN, `dlg:allow:${clientId}`);
      expect(invites(recipient)).toHaveLength(1);
      const notice = calls.slice(before).find((c) => c.method === "answerCallbackQuery");
      expect(notice?.payload.text).toContain("уже отправляется");
      // An invitation to a different client need not wait.
      await press(ADMIN, `dlg:allow:${otherId}`);
      expect(invites(other)).toHaveLength(1);
    } finally {
      release();
      holdInvite = null;
      await first;
    }
    await press(ADMIN, `dlg:allow:${clientId}`);
    expect(invites(recipient)).toHaveLength(1);
    const invitation = directChatInvite("en", `u${ADMIN}`, undefined, ADMIN).plain;
    const [stored] = await sql()`SELECT count(*)::int AS count FROM client_messages
      WHERE client_id = ${clientId} AND direction = 'out' AND text = ${invitation}`;
    expect(stored.count).toBe(1);
  });

  it("a confirmed refusal releases the invitation claim, with no automatic resend", async () => {
    const recipient = 6403;
    await text(recipient, "Synthetic chat after a refusal");
    const { findClientIdByTg } = await import("@/server/crm");
    const { clientBrief } = await import("@/server/dialogs");
    const clientId = (await findClientIdByTg(recipient))!;
    const invites = () => sent(recipient).filter((t) => /private chat/.test(t));
    inviteFailure = { recipient, errorCode: 400, description: "Bad Request: chat not found" };
    try {
      await press(ADMIN, `dlg:allow:${clientId}`);
      expect(invites()).toHaveLength(1);
      expect((await clientBrief(clientId))?.direct_allowed_at).toBeNull();
    } finally {
      inviteFailure = null;
    }
    await press(ADMIN, `dlg:allow:${clientId}`);
    expect(invites()).toHaveLength(2);
    expect((await clientBrief(clientId))?.direct_allowed_at).not.toBeNull();
  });

  it("an unanswered invitation times out without marking delivery or resending", async () => {
    const recipient = 6404;
    await text(recipient, "Synthetic chat with late transport");
    const { findClientIdByTg } = await import("@/server/crm");
    const { clientBrief } = await import("@/server/dialogs");
    const clientId = (await findClientIdByTg(recipient))!;
    const before = calls.length;
    timeoutInvite = { recipient };
    try {
      await press(ADMIN, `dlg:allow:${clientId}`);
      expect(timeoutInvite.signal?.aborted).toBe(true);
      const effects = calls.slice(before);
      expect(
        effects.filter((c) => c.method === "sendMessage" && c.payload.chat_id === recipient),
      ).toHaveLength(1);
      expect(effects.find((c) => c.method === "answerCallbackQuery")?.payload.text).toContain(
        "Доставка ссылки не подтверждена",
      );
      expect((await clientBrief(clientId))?.direct_allowed_at).toBeNull();
    } finally {
      timeoutInvite = null;
    }
  }, 10_000);

  it("does not contact a guest after the manager loses rights before sending", async () => {
    const recipient = 6405;
    await text(recipient, "Synthetic permission change");
    const { findClientIdByTg } = await import("@/server/crm");
    const clientId = (await findClientIdByTg(recipient))!;
    const before = calls.length;
    remainingInviteRights = 1;
    try {
      await press(ADMIN, `dlg:allow:${clientId}`);
      const effects = calls.slice(before);
      expect(
        effects.some((c) => c.method === "sendMessage" && c.payload.chat_id === recipient),
      ).toBe(false);
      expect(effects.find((c) => c.method === "answerCallbackQuery")?.payload.text).toBe(
        "Недостаточно прав.",
      );
    } finally {
      remainingInviteRights = null;
    }
  });

  it.each([
    [6301, 429, "Too Many Requests", "Доставка ссылки не подтверждена"],
    [6302, 400, "Bad Request: chat not found", "Блокировка не подтверждена"],
    [
      6303,
      403,
      "Forbidden: bot was blocked by the user",
      "Telegram подтвердил блокировку этого бота",
    ],
    [6304, undefined, "", "Доставка ссылки не подтверждена"],
    [6305, 403, "Forbidden: not enough rights", "Блокировка не подтверждена"],
    [6306, 403, "Forbidden: user is deactivated", "аккаунт клиента деактивирован"],
  ] as const)(
    "the invitation reports only confirmed delivery evidence for guest %i",
    async (guest, errorCode, description, expected) => {
      await text(guest, "Synthetic private-chat request");
      const { findClientIdByTg } = await import("@/server/crm");
      const { clientBrief } = await import("@/server/dialogs");
      const { sql } = await import("@/server/db");
      const clientId = (await findClientIdByTg(guest))!;
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        inviteFailure = {
          recipient: guest,
          errorCode,
          description: description + " SYNTHETIC_PROVIDER_PRIVATE",
        };
        const before = calls.length;
        await press(ADMIN, `dlg:allow:${clientId}`);
        const effects = calls.slice(before);
        expect(
          effects.filter((c) => c.method === "sendMessage" && c.payload.chat_id === guest),
        ).toHaveLength(1);
        const ack = effects.filter((c) => c.method === "answerCallbackQuery");
        expect(ack).toHaveLength(1);
        expect(ack[0].payload.text).toContain(expected);
        expect(ack[0].payload.text).not.toContain("SYNTHETIC_PROVIDER_PRIVATE");
        expect(warn.mock.calls.flat().map(String).join(" ")).not.toContain(
          "SYNTHETIC_PROVIDER_PRIVATE",
        );
        expect((await clientBrief(clientId))?.direct_allowed_at).toBeNull();
        const { directChatInvite } = await import("./relay");
        const invitation = directChatInvite("en", `u${ADMIN}`, undefined, ADMIN).plain;
        const [stored] = await sql()`SELECT count(*)::int AS count FROM client_messages
        WHERE client_id = ${clientId} AND direction = 'out' AND text = ${invitation}`;
        expect(stored.count).toBe(0);
      } finally {
        inviteFailure = null;
        warn.mockRestore();
      }
    },
  );

  it.each([undefined, new Error("SYNTHETIC_PRIVATE_PROGRESS")])(
    "a failed progress reply neither blocks an archived message nor logs its raw error (%j)",
    async (reason) => {
      const guest = reason === undefined ? 6001 : 6002;
      const marker = `Synthetic concierge message ${guest}`;
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        progressFailure = { recipient: guest, reason };
        const messageId = await text(guest, marker);
        const matched = () => sent(ADMIN).filter((message) => message.includes(marker));
        await vi.waitFor(() => expect(matched()).toHaveLength(1));
        const { sql } = await import("@/server/db");
        const [stored] = await sql()`SELECT count(*)::int AS count FROM client_messages
          WHERE direction = 'in' AND text = ${marker}`;
        expect(stored?.count).toBe(1);
        expect(warn.mock.calls.flat().map(String).join(" ")).not.toContain(
          "SYNTHETIC_PRIVATE_PROGRESS",
        );
        await text(guest, marker, messageId);
        expect(matched()).toHaveLength(1);
      } finally {
        progressFailure = null;
        warn.mockRestore();
      }
    },
  );
  it("reports a refused manager notification without putting recipient or provider details in logs", async () => {
    const marker = "Synthetic inbound message about a private booking";
    const description = "Bad Request: chat not found (SYNTHETIC_PRIVATE_PROVIDER_PAYLOAD)";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      relayRefusal = { marker, description };
      await text(6601, marker);
      const matchingCalls = () => to(ADMIN).filter((call) => String(call.payload.text).includes(marker));
      await vi.waitFor(() => expect(error.mock.calls.length).toBeGreaterThanOrEqual(2));
      const diagnostics = error.mock.calls.filter(([line]) =>
        typeof line === "string" && line.includes("guest relay"));
      expect(diagnostics).toEqual([
        ["[relay] guest relay delivery abandoned:", "chat_not_found"],
        ["[relay] guest relay delivery failed:", "chat_not_found"],
      ]);
      expect(matchingCalls()).toHaveLength(1);
      const { sql } = await import("@/server/db");
      const [stored] = await sql()`SELECT count(*)::int AS count FROM client_messages
        WHERE direction = 'in' AND text = ${marker}`;
      expect(stored?.count).toBe(1);
    } finally {
      relayRefusal = null;
      error.mockRestore();
    }
  });

});
