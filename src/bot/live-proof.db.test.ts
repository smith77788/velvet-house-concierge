import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// "Живое доказательство" end to end against a real Postgres, with the
// Telegram API faked: a guest asks, the model records a кружок, the guest gets
// it protected with their code word under it.

const DB = process.env.TEST_DATABASE_URL;

type Call = { method: string; payload: Record<string, unknown>; id: number };

describe.skipIf(!DB)("live proof (real DB)", () => {
  const ADMIN = 1;
  const MODEL = 3100;
  const CLIENT = 4100;
  const OTHER = 4101;
  const calls: Call[] = [];
  const passedOn: string[] = [];
  let bot: import("grammy").Bot;
  let upd = 1;
  let msgId = 1;
  let profileId = "";

  const to = (chat: number) => calls.filter((c) => c.payload.chat_id === chat);
  const lastText = (chat: number) => String(to(chat).at(-1)?.payload.text ?? "");
  const sentText = (chat: number) =>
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
        entities: t.startsWith("/")
          ? [{ type: "bot_command", offset: 0, length: t.split(" ")[0].length }]
          : undefined,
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
  async function circle(
    from: number,
    opts: { replyTo?: number; duration?: number; fwd?: boolean } = {},
  ) {
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: msgId++,
        date: 0,
        chat: chat(from),
        from: user(from),
        video_note: {
          file_id: "f",
          file_unique_id: "u",
          length: 240,
          duration: opts.duration ?? 8,
        },
        ...(opts.fwd
          ? { forward_origin: { type: "hidden_user", sender_user_name: "x", date: 0 } }
          : {}),
        ...(opts.replyTo
          ? { reply_to_message: { message_id: opts.replyTo, date: 0, chat: chat(from), text: "x" } }
          : {}),
      },
    } as never);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(DB!, "liveproof");
    process.env.ADMIN_IDS = String(ADMIN);
    process.env.BOT_TOKEN = "123:fake";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 }),
      ),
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
    const { registerLiveProof } = await import("./live-proof");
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
      const id = msgId++;
      calls.push({ method, payload: payload as Record<string, unknown>, id });
      const result =
        method.startsWith("send") || method === "copyMessage"
          ? { message_id: id, date: 0, chat: { id: 0, type: "private" } }
          : true;
      return { ok: true, result } as never;
    });
    registerLiveProof(bot, { isAdmin: (id) => id === ADMIN, webAppUrl: "https://app.test" });
    // Stands in for the model chat and the concierge relay registered after it.
    bot.on("message", (ctx) => {
      passedOn.push(ctx.message.video_note ? "circle" : (ctx.message.text ?? ""));
    });
  });

  afterAll(async () => {
    const { sql } = await import("@/server/db");
    await sql().end();
    vi.unstubAllGlobals();
  });

  let prompt = 0;
  let code = "";

  it("a guest asks and gets a code word; the model gets the request without the guest's identity", async () => {
    await text(CLIENT, `/start lp_${profileId}`);
    const toClient = lastText(CLIENT);
    expect(toClient).toMatch(/Запрос отправлен: Анна/);
    code = /кодовое слово: <b>([^<]+)<\/b>/.exec(toClient)![1];
    expect(code).toMatch(/^[а-яё]+ \d{2}$/);

    const req = to(MODEL).at(-1)!;
    prompt = req.id;
    expect(String(req.payload.text)).toContain(`«${code}»`);
    expect(String(req.payload.text)).toMatch(/Гость [0-9A-F]{4}/);
    expect(String(req.payload.text)).not.toMatch(/4100/);

    // A second tap does not disturb the model again.
    const before = to(MODEL).length;
    await press(CLIENT, `lp:ask:${profileId}`);
    expect(to(MODEL).length).toBe(before);
    expect(lastText(CLIENT)).toContain(code);
  });

  it("refuses a forwarded or too short кружок, and ignores someone who wasn't asked", async () => {
    await circle(MODEL, { replyTo: prompt, fwd: true });
    expect(lastText(MODEL)).toMatch(/Пересланный кружок/);
    await circle(MODEL, { replyTo: prompt, duration: 1 });
    expect(lastText(MODEL)).toMatch(/слишком короткий/);
    // A stranger's кружок just goes on to the usual handlers.
    await circle(OTHER, { replyTo: prompt });
    expect(passedOn).toEqual(["circle"]);
    expect(to(CLIENT).some((c) => c.method === "copyMessage")).toBe(false);
  });

  it("delivers the model's кружок protected, with the code word under it, exactly once", async () => {
    await circle(MODEL, { replyTo: prompt });
    const copy = to(CLIENT).find((c) => c.method === "copyMessage")!;
    expect(copy.payload.from_chat_id).toBe(MODEL);
    expect(copy.payload.protect_content).toBe(true);
    const note = to(CLIENT).at(-1)!;
    expect(String(note.payload.text)).toContain(`«${code}»`);
    expect(JSON.stringify(note.payload.reply_markup)).toContain(`gc:${profileId}`);
    expect(sentText(MODEL)).toMatch(/Кружок отправлен гостю/);

    // The request is closed: another кружок or a decline does nothing for the guest.
    const n = to(CLIENT).length;
    await circle(MODEL, { replyTo: prompt });
    const { sql } = await import("@/server/db");
    const [p] = await sql()<{ id: string }[]>`SELECT id FROM live_proofs LIMIT 1`;
    await press(MODEL, `lp:no:${p.id}`);
    expect(to(CLIENT).length).toBe(n);

    const { deliveredCounts } = await import("@/server/live-proof");
    expect((await deliveredCounts([profileId])).get(profileId)).toBe(1);
  });

  it("the model may decline via the armed flow too; the guest hears it kindly", async () => {
    const { sql } = await import("@/server/db");
    await sql()`DELETE FROM live_proofs`;
    await press(OTHER, `lp:ask:${profileId}`);
    const [p] = await sql()<
      { id: string }[]
    >`SELECT id FROM live_proofs WHERE client_tg_id = ${OTHER}`;
    await press(MODEL, `lp:no:${p.id}`);
    expect(lastText(OTHER)).toMatch(/не может записать кружок/);
    const [row] = await sql()<
      { status: string }[]
    >`SELECT status FROM live_proofs WHERE id = ${p.id}`;
    expect(row.status).toBe("declined");
  });

  it("'Записать' then a plain кружок answers the request", async () => {
    const { sql } = await import("@/server/db");
    await sql()`DELETE FROM live_proofs`;
    await press(CLIENT, `lp:ask:${profileId}`);
    const [p] = await sql()<
      { id: string }[]
    >`SELECT id FROM live_proofs WHERE client_tg_id = ${CLIENT}`;
    // Someone who wasn't asked can't arm it.
    await press(OTHER, `lp:rec:${p.id}`);
    expect(calls.filter((c) => c.method === "answerCallbackQuery").at(-1)!.payload.text).toMatch(
      /не вам/,
    );
    await press(MODEL, `lp:rec:${p.id}`);
    expect(lastText(MODEL)).toMatch(/Жду кружок/);
    await circle(MODEL);
    expect(sentText(MODEL)).toMatch(/Кружок отправлен гостю/);
  });

  it("caps new requests per day", async () => {
    const { sql } = await import("@/server/db");
    await sql()`UPDATE live_proofs SET status = 'delivered'`;
    await press(CLIENT, `lp:ask:${profileId}`);
    await sql()`UPDATE live_proofs SET status = 'delivered'`;
    await press(CLIENT, `lp:ask:${profileId}`);
    await sql()`UPDATE live_proofs SET status = 'delivered'`;
    await press(CLIENT, `lp:ask:${profileId}`);
    expect(lastText(CLIENT)).toMatch(/уже попросили 3/);
  });
});
