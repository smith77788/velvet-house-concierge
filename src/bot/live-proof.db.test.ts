import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Requesting a live video from a model was removed. The old entry points (the
// profile-card button, the Mini App row, the ?start=lp_ deep link) are gone;
// this checks the request path is inert: an old link or button only explains
// the feature is unavailable and creates no request.

const DB = process.env.TEST_DATABASE_URL;

type Call = { method: string; payload: Record<string, unknown>; id: number };

describe.skipIf(!DB)("live proof removed (real DB)", () => {
  const ADMIN = 1;
  const MODEL = 3100;
  const CLIENT = 4100;
  const calls: Call[] = [];
  let bot: import("grammy").Bot;
  let upd = 1;
  let msgId = 1;
  let profileId = "";

  const to = (chat: number) => calls.filter((c) => c.payload.chat_id === chat);
  const lastText = (chat: number) => String(to(chat).at(-1)?.payload.text ?? "");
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
  });

  afterAll(async () => {
    const { sql } = await import("@/server/db");
    await sql().end();
    vi.unstubAllGlobals();
  });

  it("the ?start=lp_ deep link only explains it is unavailable; the model is never asked", async () => {
    await text(CLIENT, `/start lp_${profileId}`);
    expect(lastText(CLIENT)).toMatch(/больше недоступен/);
    // No request reaches the model: nothing is created, nobody is disturbed.
    expect(to(MODEL).length).toBe(0);
  });

  it("an old lp:ask button does the same: no request, just a note", async () => {
    await press(CLIENT, `lp:ask:${profileId}`);
    expect(lastText(CLIENT)).toMatch(/больше недоступен/);
    expect(to(MODEL).length).toBe(0);
  });
});
