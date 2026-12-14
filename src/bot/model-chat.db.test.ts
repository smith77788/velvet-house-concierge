import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// End-to-end run of the anonymous client ⇄ model chat against a real Postgres,
// with the Telegram API faked. Runs only when TEST_DATABASE_URL points at a
// scratch DB: TEST_DATABASE_URL=postgres://… bun run test

const DB = process.env.TEST_DATABASE_URL;

type Call = { method: string; payload: Record<string, unknown>; id?: number };

describe.skipIf(!DB)("client ⇄ model chat (real DB)", () => {
  const ADMIN = 1;
  const ADMIN2 = 2;
  const MODEL = 3000;
  const CLIENT = 4000;
  const calls: Call[] = [];
  const concierge: string[] = [];
  let bot: import("grammy").Bot;
  let upd = 1;
  let msgId = 1;
  let profileId = "";
  // Accounts that never started the bot (Telegram refuses to message them).
  const unreachable = new Set<number>();

  const to = (chat: number) => calls.filter((c) => c.payload.chat_id === chat);
  const lastText = (chat: number) => String(to(chat).at(-1)?.payload.text ?? "");
  const textsTo = (chat: number) => to(chat).map((c) => String(c.payload.text ?? ""));
  const buttons = (chat: number): string[] => {
    for (const c of [...to(chat)].reverse()) {
      const kb = (c.payload.reply_markup as { inline_keyboard?: { callback_data?: string }[][] })
        ?.inline_keyboard;
      if (kb)
        return kb
          .flat()
          .map((b) => b.callback_data ?? "")
          .filter(Boolean);
    }
    return [];
  };
  const alerts = () =>
    calls
      .filter((c) => c.method === "answerCallbackQuery")
      .map((c) => String(c.payload.text ?? ""));

  const user = (id: number) => ({ id, is_bot: false, first_name: `u${id}`, username: `u${id}` });
  const chat = (id: number) => ({ id, type: "private" as const, first_name: `u${id}` });

  async function text(from: number, t: string, replyTo?: number | { id: number; botText: string }) {
    const entities = t.startsWith("/")
      ? [{ type: "bot_command" as const, offset: 0, length: t.split(" ")[0].length }]
      : undefined;
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: msgId++,
        date: 0,
        chat: chat(from),
        from: user(from),
        text: t,
        entities,
        ...(replyTo
          ? {
              reply_to_message: {
                message_id: typeof replyTo === "number" ? replyTo : replyTo.id,
                date: 0,
                chat: chat(from),
                ...(typeof replyTo === "number"
                  ? { text: "x" }
                  : { from: { id: 99, is_bot: true, first_name: "Bot" }, text: replyTo.botText }),
              },
            }
          : {}),
      },
    } as never);
  }
  async function press(from: number, data: string) {
    await bot.handleUpdate({
      update_id: upd++,
      callback_query: {
        id: String(upd),
        from: user(from),
        chat_instance: "x",
        data,
        message: { message_id: msgId++, date: 0, chat: chat(from), text: "card" },
      },
    } as never);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(DB!, "modelchat");
    process.env.ADMIN_IDS = `${ADMIN},${ADMIN2}`;
    process.env.BOT_TOKEN = "123:fake";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: { body?: string }) => {
        const m = /\/bot[^/]+\/(\w+)$/.exec(String(url));
        const id = msgId++;
        if (m && init?.body) calls.push({ method: m[1], payload: JSON.parse(init.body), id });
        return new Response(JSON.stringify({ ok: true, result: { message_id: id } }), {
          status: 200,
        });
      }),
    );

    const { insertProfile } = await import("@/server/db");
    const { patchListing, upsertPartner } = await import("@/server/listings");
    profileId = await insertProfile({
      name: "Анна",
      age: 25,
      city_slug: "moscow",
      languages: ["Русский"],
      interests: [],
      short_intro: "",
      bio: "Люблю театр и долгие прогулки по набережным вечером.",
      height_cm: null,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "published",
    });
    await upsertPartner({ userId: MODEL, kind: "model", title: "Анна" });
    await patchListing(profileId, {
      owner_tg_id: MODEL,
      owner_kind: "model",
      model_tg_id: MODEL,
      moderation: "approved",
    });

    const { Bot } = await import("grammy");
    const { registerModelChat } = await import("./model-chat");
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
    bot.api.config.use(async (_prev, method, payload) => {
      const target = (payload as { chat_id?: number }).chat_id;
      if (target !== undefined && unreachable.has(target))
        return { ok: false, error_code: 403, description: "Forbidden: bot was blocked" } as never;
      const id = msgId++;
      calls.push({ method, payload: payload as Record<string, unknown>, id });
      const result =
        method.startsWith("send") || method === "copyMessage"
          ? { message_id: id, date: 0, chat: { id: 0, type: "private" } }
          : true;
      return { ok: true, result } as never;
    });
    registerModelChat(bot, { isAdmin: (id) => id === ADMIN, webAppUrl: "https://app.test" });
    // Stands in for the concierge relay registered after the chat in the real bot.
    bot.on("message", (ctx) => {
      concierge.push(ctx.message.text ?? "");
    });
  });

  afterAll(async () => {
    const { sql } = await import("@/server/db");
    await sql().end();
    vi.unstubAllGlobals();
  });

  it("the profile card advertises the chat; contacts flags are private", async () => {
    const { listChatFlags, saveContacts } = await import("@/server/model-chat");
    expect((await listChatFlags([profileId])).get(profileId)).toEqual({
      chat: true,
      contacts: null,
    });
    await saveContacts(
      profileId,
      { telegram: "anna_m", phone: "+79991234567", whatsapp: "", other: "" },
      "chat",
      MODEL,
    );
    expect((await listChatFlags([profileId])).get(profileId)?.contacts).toBe("chat");
  });

  it("a client opens the chat from the profile and writes anonymously", async () => {
    await text(CLIENT, `/start m_${profileId}`);
    expect(lastText(CLIENT)).toMatch(/Чат с Анна/);
    await text(CLIENT, "Добрый вечер! Вы свободны в пятницу?");
    const toModel = lastText(MODEL);
    expect(toModel).toMatch(/Гость [0-9A-F]{4}/);
    expect(toModel).toMatch(/свободны в пятницу/);
    // Nothing that identifies the client's account.
    expect(toModel).not.toMatch(/u4000|4000/);
    expect(buttons(MODEL)).toEqual(expect.arrayContaining([expect.stringMatching(/^mc:share:/)]));
    expect(lastText(CLIENT)).toMatch(/Сообщение передано/);
    expect(concierge).toEqual([]);
  });

  it("the model answers with Reply and the client gets it under the profile name", async () => {
    const relayed = to(MODEL).at(-1)!.id!;
    await text(MODEL, "Добрый! Да, после семи.", relayed);
    expect(lastText(CLIENT)).toMatch(/Анна/);
    expect(lastText(CLIENT)).toMatch(/после семи/);
    expect(lastText(CLIENT)).not.toMatch(/u3000|3000/);
    const { chatsOf, chatMessages } = await import("@/server/model-chat");
    const [c] = await chatsOf(CLIENT);
    expect(c.unanswered).toBe(0);
    expect((await chatMessages(c.id)).map((m) => m.sender)).toEqual(["client", "model"]);
  });

  it("a client cannot flood the model before an answer", async () => {
    for (let i = 0; i < 5; i++) await text(CLIENT, `сообщение ${i}`);
    const before = to(MODEL).length;
    await text(CLIENT, "ещё одно");
    expect(to(MODEL).length).toBe(before);
    expect(lastText(CLIENT)).toMatch(/Дождитесь ответа/);
  });

  it("flags explicit words and prices for the moderator but still delivers", async () => {
    const { chatsOf, chatMessages } = await import("@/server/model-chat");
    const [c] = await chatsOf(CLIENT);
    await press(MODEL, `mc:act:${c.id}`);
    await text(MODEL, "Цена: 300");
    expect(lastText(CLIENT)).toMatch(/Цена: 300/);
    expect((await chatMessages(c.id)).at(-1)?.flagged).toBe("цены");
  });

  it("the model shares her contacts only after confirming", async () => {
    const { chatsOf } = await import("@/server/model-chat");
    const [c] = await chatsOf(CLIENT);
    await press(MODEL, `mc:share:${c.id}`);
    expect(textsTo(CLIENT).join("\n")).not.toMatch(/anna_m/);
    expect(buttons(MODEL)).toContain(`mc:share2:${c.id}`);
    await press(MODEL, `mc:share2:${c.id}`);
    expect(lastText(CLIENT)).toMatch(/поделилась контактами/);
    expect(lastText(CLIENT)).toMatch(/@anna_m/);
    expect((await chatsOf(CLIENT))[0].contacts_shared_at).not.toBeNull();
  });

  it("/stop returns the client to the concierge", async () => {
    await text(CLIENT, "/stop");
    expect(lastText(CLIENT)).toMatch(/вышли из чата/);
    await text(CLIENT, "вопрос консьержу");
    expect(concierge).toEqual(["вопрос консьержу"]);
  });

  it("a complaint reaches the admins with the transcript", async () => {
    const { chatsOf } = await import("@/server/model-chat");
    const [c] = await chatsOf(CLIENT);
    await press(CLIENT, `mc:rep:${c.id}`);
    expect(lastText(ADMIN)).toMatch(/Жалоба на переписку/);
    expect(lastText(ADMIN)).toMatch(/после семи/);
    await press(CLIENT, `mc:rep:${c.id}`);
    expect(alerts().at(-1)).toMatch(/уже у модератора/);
    await press(ADMIN, `mc:aok:${c.id}`);
  });

  it("a blocked client cannot write or reopen the chat", async () => {
    const { chatsOf } = await import("@/server/model-chat");
    const [c] = await chatsOf(CLIENT);
    await press(MODEL, `mc:block:${c.id}`);
    expect(lastText(CLIENT)).toMatch(/завершила переписку/);
    await text(CLIENT, `/start m_${profileId}`);
    expect(lastText(CLIENT)).toMatch(/завершила переписку/);
  });

  it("a switched-off chat is refused and points to the concierge", async () => {
    const { setChatEnabled } = await import("@/server/model-chat");
    await setChatEnabled(profileId, false);
    await text(5000, `/start m_${profileId}`);
    expect(lastText(5000)).toMatch(/не принимает сообщения/);
    await setChatEnabled(profileId, true);
    await text(MODEL, `/start m_${profileId}`);
    expect(lastText(MODEL)).toMatch(/ваша анкета/);
  });

  it("the admin overview lists the conversation with its flags", async () => {
    const { adminChatList } = await import("@/server/model-chat");
    const [row] = await adminChatList();
    expect(row).toMatchObject({
      profileName: "Анна",
      clientId: CLIENT,
      status: "blocked",
      flagged: 1,
      openReports: 0,
      contactsShared: true,
    });
  });

  it("the in-app chat reaches the model's bot, and her Reply comes back to the app", async () => {
    const APP = 6000;
    const { openChatFor, sendFromApp } = await import("@/server/model-chat-delivery");
    const { appChatList, markChatRead, chatMessages } = await import("@/server/model-chat");
    const opened = await openChatFor({ id: APP, name: "App Guest" }, profileId);
    if (!opened.ok) throw new Error(opened.reason);
    const r = await sendFromApp(opened.chat, "client", "Пишу из приложения");
    expect(r).toEqual({ ok: true, delivered: true });
    const relayed = to(MODEL).at(-1)!;
    expect(String(relayed.payload.text)).toMatch(/Пишу из приложения/);
    // An "open in the app" button next to the bot actions.
    expect(JSON.stringify(relayed.payload.reply_markup)).toMatch(/mc:act:/);

    await text(MODEL, "Ответ из бота", relayed.id);
    expect(lastText(APP)).toMatch(/Ответ из бота/);
    const [row] = await appChatList(APP);
    expect(row).toMatchObject({
      role: "client",
      title: "Анна",
      unread: 1,
      lastText: "Ответ из бота",
    });
    const last = (await chatMessages(opened.chat.id)).at(-1)!;
    await markChatRead(opened.chat.id, "client", last.id);
    expect((await appChatList(APP))[0].unread).toBe(0);
    const modelView = (await appChatList(MODEL)).find((c) => c.id === opened.chat.id)!;
    expect(modelView.title).toMatch(/^Гость [0-9A-F]{4} · Анна$/);
    expect((await chatMessages(opened.chat.id)).map((m) => m.sender)).toEqual(["client", "model"]);
    // The user's prior page is fixed. A reply can arrive before its read
    // acknowledgement is persisted and is not part of those returned bytes.
    await text(MODEL, "Более новое сообщение", relayed.id);
    expect((await appChatList(APP))[0].unread).toBe(1);
    await markChatRead(opened.chat.id, "client", last.id);
    expect((await appChatList(APP))[0].unread).toBe(1);
    const newer = (await chatMessages(opened.chat.id)).at(-1)!;
    await markChatRead(opened.chat.id, "client", newer.id);
    await markChatRead(opened.chat.id, "client", last.id);
    expect((await appChatList(APP))[0].unread).toBe(0);
  });

  it.each(["client", "model"] as const)(
    "does not wait on a busy chat row just to mark the %s side read",
    async (side) => {
      const { sql } = await import("@/server/db");
      const { openChat, storeChatMessage, chatMessages, chatReadId, markChatRead } =
        await import("@/server/model-chat");
      const other = side === "model" ? "client" : "model";
      const { chat: opened } = await openChat(
        { profileId, recipient: MODEL, name: "Fixture", published: true },
        { id: side === "client" ? 6801 : 6802, name: "Lock fixture" },
      );
      await storeChatMessage({ chatId: opened.id, sender: other, text: "Local message" });
      const last = (await chatMessages(opened.id)).at(-1)!;
      let pending: Promise<void> | undefined;
      try {
        await sql().begin(async (tx) => {
          await tx`SELECT id FROM model_chats WHERE id = ${opened.id} FOR NO KEY UPDATE`;
          pending = markChatRead(opened.id, side, last.id);
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const finished = await Promise.race([
              pending.then(() => true),
              new Promise<false>((resolve) => {
                timer = setTimeout(() => resolve(false), 1000);
              }),
            ]);
            expect(finished, "optional read marker waited for the row lock").toBe(true);
            expect(await chatReadId(opened.id, side)).toBe(0);
          } finally {
            clearTimeout(timer);
          }
        });
      } finally {
        // Let the baseline's queued UPDATE finish after releasing the lock.
        await pending;
      }
      await markChatRead(opened.id, side, last.id);
      expect(await chatReadId(opened.id, side)).toBe(last.id);
      expect(await chatReadId(opened.id, other)).toBe(0);
    },
  );

  it("the model shares contacts from the app; they show up in the conversation", async () => {
    const { openChatFor, shareContacts } = await import("@/server/model-chat-delivery");
    const { chatMessages } = await import("@/server/model-chat");
    const opened = await openChatFor({ id: 6000, name: "" }, profileId);
    if (!opened.ok) throw new Error(opened.reason);
    expect(await shareContacts(opened.chat)).toEqual({ ok: true });
    expect(lastText(6000)).toMatch(/@anna_m/);
    expect((await chatMessages(opened.chat.id)).at(-1)?.text).toMatch(/@anna_m/);
  });

  it("a profile the agency imported is answered by the team, then by the invited model", async () => {
    const GUEST = 7000;
    const MODEL2 = 3100;
    const { insertProfile } = await import("@/server/db");
    const { listChatFlags, createChatInvite, chatsOf, TEAM } = await import("@/server/model-chat");
    const agencyProfile = await insertProfile({
      name: "Вера",
      age: 24,
      city_slug: "moscow",
      languages: ["Русский"],
      interests: [],
      short_intro: "",
      bio: "Профиль, добавленный агентством из канала.",
      height_cm: null,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "published",
    });
    // No owner: the button is still shown.
    expect((await listChatFlags([agencyProfile])).get(agencyProfile)?.chat).toBe(true);

    await text(GUEST, `/start m_${agencyProfile}`);
    expect(lastText(GUEST)).toMatch(/Чат с Вера/);
    await text(GUEST, "Здравствуйте, Вера");
    // Every admin gets it and is told the agency answers.
    for (const a of [ADMIN, ADMIN2]) {
      expect(lastText(a)).toMatch(/Здравствуйте, Вера/);
      expect(lastText(a)).toMatch(/Анкета агентства/);
    }
    const [c] = await chatsOf(GUEST);
    expect(c.recipient_tg_id).toBe(TEAM);
    // The second admin answers with Reply.
    await text(ADMIN2, "Добрый день, слушаю вас", to(ADMIN2).at(-1)!.id);
    expect(lastText(GUEST)).toMatch(/Вера/);
    expect(lastText(GUEST)).toMatch(/слушаю вас/);
    expect(lastText(GUEST)).not.toMatch(/u2\b/);
    // The team sees the conversation in /chats and the app list.
    expect((await chatsOf(ADMIN)).map((x) => x.id)).toContain(c.id);
    // A manager without the leads right (texts only) neither sees nor answers it.
    const TEXTS_ONLY = 3200;
    const staff = await import("@/server/staff");
    const { roleOf, appChatList } = await import("@/server/model-chat");
    await staff.addStaff(ADMIN, { id: TEXTS_ONLY, name: "Тексты", perms: ["texts"] });
    try {
      expect((await chatsOf(TEXTS_ONLY)).map((x) => x.id)).not.toContain(c.id);
      expect((await appChatList(TEXTS_ONLY)).map((x) => x.id)).not.toContain(c.id);
      expect(roleOf(c, TEXTS_ONLY)).toBeNull();
    } finally {
      await staff.removeStaff(TEXTS_ONLY);
    }

    // The model joins by the admin's invite link and answers from now on.
    const token = await createChatInvite(agencyProfile);
    await text(MODEL2, `/start mi_${token}`);
    expect(lastText(MODEL2)).toMatch(/Вера.*теперь приходят вам/);
    await text(MODEL2, `/start mi_${token}`);
    expect(lastText(MODEL2)).toMatch(/уже использована/);
    expect((await chatsOf(GUEST))[0].recipient_tg_id).toBe(MODEL2);
    const adminCalls = to(ADMIN).length;
    await text(GUEST, "Можно на субботу?");
    expect(lastText(MODEL2)).toMatch(/на субботу/);
    expect(to(ADMIN).length).toBe(adminCalls);

    const { unlinkChatResponder } = await import("@/server/model-chat");
    await unlinkChatResponder(agencyProfile);
    expect((await chatsOf(GUEST))[0].recipient_tg_id).toBe(TEAM);
    await text(GUEST, "/stop");
    expect(await (await import("@/server/model-chat")).eraseClientChats(GUEST)).toBe(1);
  });

  it("an owner writing to a profile they placed gets it and answers as the profile", async () => {
    const { insertProfile } = await import("@/server/db");
    const { patchListing } = await import("@/server/listings");
    const { openChatFor, sendFromApp } = await import("@/server/model-chat-delivery");
    const { chatMessages, TEAM, eraseClientChats } = await import("@/server/model-chat");
    const own = await insertProfile({
      name: "Лана",
      age: 23,
      city_slug: "moscow",
      languages: ["Русский"],
      interests: [],
      short_intro: "",
      bio: "Анкета, которую владелец разместил сам.",
      height_cm: null,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "published",
    });
    await patchListing(own, { owner_tg_id: ADMIN, owner_kind: "agency", moderation: "approved" });
    // Placed by an owner: the agency's profile, answered by the whole team.
    const opened = await openChatFor({ id: ADMIN, name: "Owner" }, own);
    if (!opened.ok) throw new Error(opened.reason);
    expect(opened.chat.recipient_tg_id).toBe(TEAM);

    // With another admin around, the other admin gets it.
    expect(await sendFromApp(opened.chat, "client", "Проверка связи")).toEqual({
      ok: true,
      delivered: true,
    });
    expect(lastText(ADMIN2)).toMatch(/Проверка связи/);

    // Alone in the team, the owner gets it themselves and a Reply answers as Лана.
    process.env.ADMIN_IDS = `${ADMIN}`;
    try {
      expect(await sendFromApp(opened.chat, "client", "Есть кто?")).toEqual({
        ok: true,
        delivered: true,
      });
      const relayed = to(ADMIN).at(-1)!;
      expect(String(relayed.payload.text)).toMatch(/Есть кто\?/);
      expect(String(relayed.payload.text)).toMatch(/со своего аккаунта/);
      await text(ADMIN, "Да, слушаю", relayed.id);
      // The answer comes back to the owner's client side, under the profile name.
      const answer = textsTo(ADMIN).filter(Boolean).at(-1);
      expect(answer).toMatch(/Лана/);
      expect(answer).toMatch(/Да, слушаю/);
      expect((await chatMessages(opened.chat.id)).map((m) => m.sender)).toEqual([
        "client",
        "client",
        "model",
      ]);
    } finally {
      process.env.ADMIN_IDS = `${ADMIN},${ADMIN2}`;
    }
    await eraseClientChats(ADMIN);
  });

  it("a model who never started the bot: the team gets her messages and answers for her", async () => {
    const SILENT = 3900;
    const GUEST = 7100;
    const { insertProfile } = await import("@/server/db");
    const { patchListing, upsertPartner } = await import("@/server/listings");
    const { chatMessages, chatsOf, eraseClientChats } = await import("@/server/model-chat");
    const p = await insertProfile({
      name: "Ника",
      age: 26,
      city_slug: "moscow",
      languages: ["Русский"],
      interests: [],
      short_intro: "",
      bio: "Модель, которая ещё не открыла бота.",
      height_cm: null,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "published",
    });
    await upsertPartner({ userId: SILENT, kind: "model", title: "Ника" });
    await patchListing(p, { owner_tg_id: SILENT, owner_kind: "model", moderation: "approved" });
    unreachable.add(SILENT);
    await text(GUEST, `/start m_${p}`);
    await text(GUEST, "Добрый вечер, Ника");
    for (const a of [ADMIN, ADMIN2]) {
      expect(lastText(a)).toMatch(/Добрый вечер, Ника/);
      expect(lastText(a)).toMatch(/Модель не получила/);
    }
    expect(lastText(GUEST)).toMatch(/Сообщение передано/);
    await text(ADMIN, "Здравствуйте! Ника на связи с 19:00", to(ADMIN).at(-1)!.id);
    expect(lastText(GUEST)).toMatch(/Ника/);
    expect(lastText(GUEST)).toMatch(/на связи с 19:00/);
    const [c] = await chatsOf(GUEST);
    expect((await chatMessages(c.id)).map((m) => m.sender)).toEqual(["client", "model"]);
    unreachable.delete(SILENT);
    await eraseClientChats(GUEST);
  });

  it("tells an English-speaking guest about the chat in English, once", async () => {
    const EN = 7000;
    const { upsertTelegramClient } = await import("@/server/crm");
    await upsertTelegramClient({ id: EN, first_name: "Guest", language_code: "en-GB" }, "bot");
    const { openChatFor, sendFromApp, shareContacts } =
      await import("@/server/model-chat-delivery");
    const { getChat } = await import("@/server/model-chat");
    const opened = await openChatFor({ id: EN, name: "Guest" }, profileId);
    if (!opened.ok) throw new Error(opened.reason);
    await sendFromApp(opened.chat, "client", "Hello");
    const chat = (await getChat(opened.chat.id))!;
    // The model's answer arrives with buttons in the guest's language.
    await sendFromApp(chat, "model", "Здравствуйте");
    expect(JSON.stringify(to(EN).at(-1)!.payload.reply_markup)).toMatch(/Reply: Анна/);
    await shareContacts(chat);
    expect(lastText(EN)).toMatch(/^📇 Анна shared her contacts:/);

    await press(MODEL, `mc:block:${chat.id}`);
    expect(lastText(EN)).toMatch(/Анна has ended the conversation/);
    // A second tap on the same card sends nothing more to the guest.
    const before = to(EN).length;
    await press(MODEL, `mc:block:${chat.id}`);
    expect(to(EN).length).toBe(before);
  });

  it("a private profile opens a chat only for club members and staff", async () => {
    const { openChatFor } = await import("@/server/model-chat-delivery");
    const { updateProfile } = await import("@/server/db");
    const { grantAccess } = await import("@/server/club");
    const OUTSIDER = 6100;
    const MEMBER = 6101;
    await updateProfile(profileId, { private: true });
    try {
      expect(await openChatFor({ id: OUTSIDER, name: "" }, profileId)).toEqual({
        ok: false,
        reason: "missing",
      });
      await grantAccess(MEMBER, "all", 30);
      expect((await openChatFor({ id: MEMBER, name: "" }, profileId)).ok).toBe(true);
      expect((await openChatFor({ id: ADMIN2, name: "" }, profileId)).ok).toBe(true);
    } finally {
      await updateProfile(profileId, { private: false });
    }
  });

  it("/forget erases the client's conversations", async () => {
    const { eraseClientChats, chatsOf } = await import("@/server/model-chat");
    expect(await eraseClientChats(CLIENT)).toBe(1);
    expect(await eraseClientChats(6000)).toBe(1);
    expect(await chatsOf(CLIENT)).toEqual([]);
  });

  it("never reroutes an unlinked bot conversation Reply into another active conversation", async () => {
    const A = 8601;
    const B = 8602;
    const { openChatFor } = await import("@/server/model-chat-delivery");
    const { activeChat, chatMessages, rememberChatRelay, setActive } =
      await import("@/server/model-chat");
    const a = await openChatFor({ id: A, name: "Fixture A" }, profileId);
    const b = await openChatFor({ id: B, name: "Fixture B" }, profileId);
    if (!a.ok || !b.ok) throw new Error("fixture chat unavailable");
    await setActive(MODEL, b.chat.id);
    const missing = 9_000_000;
    const snapshot = [to(A).length, to(B).length, concierge.length];
    await text(MODEL, "unlinked fixture", { id: missing, botText: "💬 Гость fixture" });
    expect(lastText(MODEL)).toContain("Ответ не отправлен");
    expect([to(A).length, to(B).length, concierge.length]).toEqual(snapshot);
    expect(await chatMessages(a.chat.id)).toHaveLength(0);
    expect(await chatMessages(b.chat.id)).toHaveLength(0);
    expect((await activeChat(MODEL))?.id).toBe(b.chat.id);

    await rememberChatRelay(MODEL, missing, a.chat.id, "model");
    await text(MODEL, "linked fixture", { id: missing, botText: "💬 Гость fixture" });
    expect(lastText(A)).toContain("linked fixture");
    expect(to(B)).toHaveLength(snapshot[1]);
    expect((await activeChat(MODEL))?.id).toBe(a.chat.id);

    // A recorded Reply is not permission to speak for a different conversation.
    await setActive(A, a.chat.id);
    await rememberChatRelay(A, missing + 2, b.chat.id, "client");
    const modelBefore = to(MODEL).length;
    await text(A, "denied fixture", { id: missing + 2, botText: "💬 fixture" });
    expect(lastText(A)).toContain("Ответ не отправлен");
    expect(to(MODEL)).toHaveLength(modelBefore);
    expect((await activeChat(A))?.id).toBe(a.chat.id);

    // Existing non-model bot replies retain their ordinary route.
    await text(MODEL, "/stop");
    await text(MODEL, "ordinary reply fixture", { id: missing + 1, botText: "Other bot prompt" });
    expect(concierge.at(-1)).toBe("ordinary reply fixture");
    expect(to(B)).toHaveLength(snapshot[1]);
  });
});
