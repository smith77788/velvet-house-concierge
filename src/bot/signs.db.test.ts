/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// «Язык без слов» against a real Postgres, with the Telegram API faked: the
// pack is drawn for the guest, a sticker from it becomes a request with a 👌,
// someone else's sticker does nothing, and memory signs repeat an evening.

const DB = process.env.TEST_DATABASE_URL;

type Call = { method: string; payload: Record<string, unknown> };

describe.skipIf(!DB)("personal sign language (real DB)", () => {
  const ADMIN = 1;
  const GUEST = 5200;
  const OTHER = 5201;
  const calls: Call[] = [];
  const passedOn: string[] = [];
  const packs = new Map<string, { file_unique_id: string; emoji: string }[]>();
  let bot: import("grammy").Bot;
  let sql: typeof import("@/server/db").sql;
  let upd = 1;
  let msgId = 1;
  let uniq = 1;

  const to = (chat: number) => calls.filter((c) => c.payload.chat_id === chat);
  const lastText = (chat: number) =>
    String(
      to(chat)
        .filter((c) => c.method === "sendMessage")
        .at(-1)?.payload.text ?? "",
    );
  const user = (id: number) => ({ id, is_bot: false, first_name: `u${id}`, username: `u${id}` });
  const chat = (id: number) => ({ id, type: "private" as const, first_name: `u${id}` });

  async function text(from: number, t: string) {
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: msgId++,
        date: 0,
        chat: chat(from),
        from: user(from),
        text: t,
        entities: [{ type: "bot_command", offset: 0, length: t.split(" ")[0].length }],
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
  async function sticker(from: number, setName: string | undefined, emoji: string, unique = "z") {
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: msgId++,
        date: 0,
        chat: chat(from),
        from: user(from),
        sticker: {
          file_id: "f",
          file_unique_id: unique,
          type: "regular",
          width: 512,
          height: 512,
          is_animated: false,
          is_video: false,
          emoji,
          ...(setName ? { set_name: setName } : {}),
        },
      },
    } as never);
  }
  const leads = async () =>
    sql()<{ notes: string; date: string | null; profile_name: string | null }[]>`
      SELECT notes, date, profile_name FROM leads WHERE tg_user_id = ${GUEST} ORDER BY created_at`;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(DB!, "signs");
    process.env.ADMIN_IDS = String(ADMIN);
    process.env.BOT_TOKEN = "123:fake";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 }),
      ),
    );
    ({ sql } = await import("@/server/db"));
    const { Bot } = await import("grammy");
    const { registerSigns } = await import("./signs");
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
      const p = payload as Record<string, any>;
      calls.push({ method, payload: p });
      if (method === "createNewStickerSet")
        packs.set(
          p.name,
          p.stickers.map((s: any) => ({ file_unique_id: `s${uniq++}`, emoji: s.emoji_list[0] })),
        );
      if (method === "addStickerToSet")
        packs.get(p.name)!.push({ file_unique_id: `m${uniq++}`, emoji: p.sticker.emoji_list[0] });
      if (method === "getStickerSet")
        return { ok: true, result: { name: p.name, stickers: packs.get(p.name) ?? [] } } as never;
      const result = method.startsWith("send")
        ? { message_id: msgId++, date: 0, chat: { id: 0, type: "private" } }
        : true;
      return { ok: true, result } as never;
    });
    registerSigns(bot);
    bot.on("message", (ctx) => {
      passedOn.push(ctx.message.sticker ? "sticker" : (ctx.message.text ?? ""));
    });
  });

  afterAll(async () => {
    await sql().end();
    vi.unstubAllGlobals();
  });

  let pack = "";

  it("draws a personal pack with a neutral name and explains it", async () => {
    await text(GUEST, "/signs");
    expect(lastText(GUEST)).toContain("Язык без слов");
    await press(GUEST, "sg:make");
    const made = calls.find((c) => c.method === "createNewStickerSet")!.payload as any;
    pack = made.name;
    expect(pack).toMatch(/^p[0-9a-f]{12}_by_test_bot$/);
    expect(pack).not.toContain(String(GUEST));
    expect(made.title).toMatch(/^Узоры \d{4}$/);
    expect(made.user_id).toBe(GUEST);
    expect(made.stickers).toHaveLength(6);
    expect(lastText(GUEST)).toContain("Ваш личный язык");
    expect(JSON.stringify(to(GUEST).at(-1)!.payload.reply_markup)).toContain(
      `t.me/addstickers/${pack}`,
    );
    // Asking again does not draw a second pack.
    await press(GUEST, "sg:make");
    expect(calls.filter((c) => c.method === "createNewStickerSet")).toHaveLength(1);
  });

  it("a sign becomes a request and is answered with a reaction", async () => {
    await sticker(GUEST, pack, "🌙");
    const [l] = await leads();
    expect(l.notes).toContain("свободен сегодня");
    expect(l.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const reaction = calls.filter((c) => c.method === "setMessageReaction").at(-1)!;
    expect(JSON.stringify(reaction.payload.reaction)).toContain("👌");
    expect(passedOn).toEqual([]);
  });

  it("someone else's sticker from the pack does nothing; other stickers pass on", async () => {
    await sticker(OTHER, pack, "🌙");
    expect(lastText(OTHER)).toMatch(/другого человека/);
    await sticker(GUEST, "SomePublicPack", "😀");
    await sticker(GUEST, undefined, "😀");
    expect(passedOn).toEqual(["sticker", "sticker"]);
    expect(await leads()).toHaveLength(1);
  });

  it("status answers in words; stop tells the managers", async () => {
    await sticker(GUEST, pack, "❓");
    expect(lastText(GUEST)).toMatch(/Заявка принята/);
    await sticker(GUEST, pack, "✋️");
    // Managers are written to over the raw Bot API (fetch), not through grammY.
    const bodies = vi
      .mocked(fetch)
      .mock.calls.map((c) => String((c[1] as { body?: string } | undefined)?.body ?? ""));
    expect(bodies.some((b) => b.includes("просит отменить заявку"))).toBe(true);
  });

  it("an evening that took place adds a memory sign that repeats it", async () => {
    await sql()`
      UPDATE leads SET status = 'closed', outcome = 'done', profile_name = 'Анна', city = 'moscow'
      WHERE tg_user_id = ${GUEST}`;
    await text(GUEST, "/signs");
    const added = calls.filter((c) => c.method === "addStickerToSet");
    expect(added).toHaveLength(1);
    expect(lastText(GUEST)).toMatch(/знак-память: вечер с Анна/);
    const memory = packs.get(pack)!.at(-1)!;
    await sticker(GUEST, pack, "✨", memory.file_unique_id);
    const all = await leads();
    expect(all.at(-1)!.notes).toContain("повторить вечер из памяти (Анна)");
    expect(all.at(-1)!.profile_name).toBe("Анна");
    // Nothing new to remember: no second memory.
    await text(GUEST, "/signs");
    expect(calls.filter((c) => c.method === "addStickerToSet")).toHaveLength(1);
  });
});
