import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Inline results (@bot in any chat) against a real Postgres, Telegram faked.
// Guest passes were removed, so the pass card is gone; what remains is the
// recommendation with a picture, profile photo cards and the topic menu.

const BASE = process.env.TEST_DATABASE_URL;

type Call = { method: string; payload: Record<string, unknown> };
const APP = "https://app.example";

describe.skipIf(!BASE)("inline results (real DB)", () => {
  const GIVER = 7000;
  const calls: Call[] = [];
  let bot: import("grammy").Bot;
  let sql: typeof import("@/server/db").sql;
  let upd = 1;

  const user = (id: number) => ({ id, is_bot: false, first_name: `u${id}` });
  const last = (method: string) => calls.filter((c) => c.method === method).at(-1)!.payload;

  async function inline(from: number, query = "") {
    await bot.handleUpdate({
      update_id: upd++,
      inline_query: { id: `iq${upd}`, from: user(from), query, offset: "" },
    } as never);
    return last("answerInlineQuery").results as Array<{
      id: string;
      type: string;
      title?: string;
      description?: string;
      input_message_content?: { link_preview_options?: { url?: string; is_disabled?: boolean } };
      reply_markup?: { inline_keyboard: { callback_data?: string; url?: string }[][] };
    }>;
  }
  async function inlineAt(from: number, query: string, offset: string) {
    await bot.handleUpdate({
      update_id: upd++,
      inline_query: { id: `iq${upd}`, from: user(from), query, offset },
    } as never);
    return last("answerInlineQuery") as {
      results: Array<{ id: string }>;
      next_offset?: string;
    };
  }
  async function press(from: number, data: string, inlineId = "im1") {
    await bot.handleUpdate({
      update_id: upd++,
      callback_query: {
        id: `cb${upd}`,
        from: user(from),
        chat_instance: "x",
        data,
        inline_message_id: inlineId,
      },
    } as never);
    return last("answerCallbackQuery");
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "inline");
    process.env.BOT_TOKEN = "123:fake";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: true, result: true }), { status: 200 })),
    );
    ({ sql } = await import("@/server/db"));
    const club = await import("@/server/club");
    const { Bot } = await import("grammy");
    const { registerInline } = await import("./inline");
    bot = new Bot("123:fake", {
      botInfo: { id: 99, is_bot: true, first_name: "Bot", username: "test_bot" } as never,
    });
    bot.api.config.use(async (_prev, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      return { ok: true, result: true } as never;
    });
    registerInline(bot, APP);
    await club.grantAccess(GIVER, "all", 30);
    // A small published catalogue so the menu has a city card and the cards
    // can wear real profile photos.
    for (const n of [1, 2]) {
      const [p] = await sql()<{ id: string }[]>`
        INSERT INTO profiles (name, age, city_slug, status, private, short_intro, availability)
        VALUES (${`Сид ${n}`}, 24, 'moscow', 'published', false, '', 'available') RETURNING id`;
      await sql()`INSERT INTO photos (profile_id, file_name, sort_order)
        VALUES (${p.id}, ${`https://cdn.example/seed${n}.jpg`}, 0)`;
    }
    const { resetBrowseCache } = await import("./browse");
    resetBrowseCache();
  });

  afterAll(async () => {
    await sql().end();
    vi.unstubAllGlobals();
  });

  it("with nothing typed, shows no sendable result, only the catalogue opening over the same chat", async () => {
    const res = await inline(7100);
    expect(res).toEqual([]);
    const ans = last("answerInlineQuery") as {
      button?: { text: string; web_app?: { url: string }; start_parameter?: string };
    };
    // A Mini App over this chat, not a trip to the bot's private chat.
    expect(ans.button?.web_app?.url).toBe(`${APP}/share?from=inline`);
    expect(ans.button?.start_parameter).toBeUndefined();
    expect(ans.button?.text).toMatch(/каталог/i);
    // Inside a category no category card is ever a sendable result either.
    const posts = await inline(7100, "посты");
    expect(posts.some((r) => r.id.startsWith("cat:"))).toBe(false);
    expect(posts.every((r) => r.id.startsWith("poster:"))).toBe(true);
  });

  it("«send <id>» from the catalogue answers with exactly that one post", async () => {
    const { sendQuery } = await import("./inline");
    const posts = await inline(GIVER, "посты");
    const pick = posts[1]!;
    const res = await inline(GIVER, sendQuery(pick.id));
    expect(res.map((r) => r.id)).toEqual([pick.id]);
    const profile = (await inline(GIVER, "анкеты"))[0]!;
    expect((await inline(GIVER, sendQuery(profile.id))).map((r) => r.id)).toEqual([profile.id]);
    const card = (await inline(GIVER, "разделы")).find((r) => r.id === "faq")!;
    expect((await inline(GIVER, sendQuery(card.id))).map((r) => r.id)).toEqual(["faq"]);
    // An unknown id sends nothing.
    expect(await inline(GIVER, sendQuery("poster:nope"))).toEqual([]);
  });

  it("the catalogue lists the same posts by section, each findable by its id", async () => {
    const { shareSections } = await import("./inline");
    const sections = await shareSections({ userId: GIVER, lang: "ru", bot: "test_bot", app: APP });
    expect(sections.map((s) => s.key)).toEqual(["profiles", "posts", "menu"]);
    for (const s of sections) expect(s.items.length).toBeGreaterThan(0);
    const posts = await inline(GIVER, "посты");
    expect(sections[1]!.items.map((i) => i.id)).toEqual(posts.map((r) => r.id));
    const poster = sections[1]!.items[0]!;
    expect(poster.photo).toContain("/promo/");
    expect(poster.text).not.toMatch(/<[a-z]/i);
  });

  it("?start=cats shows the categories as buttons that return to the chat filtered", async () => {
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: 7100, type: "private", first_name: "u" },
        from: user(7100),
        text: "/start cats",
        entities: [{ type: "bot_command", offset: 0, length: 6 }],
      },
    } as never);
    const msg = last("sendMessage") as {
      reply_markup: { inline_keyboard: { switch_inline_query?: string }[][] };
    };
    const buttons = msg.reply_markup.inline_keyboard.flat() as Record<string, unknown>[];
    const q = buttons.map((b) => b.switch_inline_query);
    expect(q).toEqual([
      "анкеты",
      "анкеты свободна",
      "анкеты новые",
      "анкеты топ",
      "анкеты выезд",
      "посты",
      "разделы",
    ]);
    // Pure navigation: every button only re-opens the inline field, none sends.
    for (const b of buttons) expect(Object.keys(b).sort()).toEqual(["switch_inline_query", "text"]);
    expect(msg.reply_markup.inline_keyboard.every((row) => row.length > 0)).toBe(true);
  });

  it("offers no guest-pass card, and a catalogue button that opens the Mini App with the sharer's referral", async () => {
    expect((await inline(7100, "анкеты")).some((r) => r.id === "pass")).toBe(false);
    // The ready-made posts carry the catalogue button.
    const res = await inline(7100, "посты");
    const urls = res.flatMap((r) =>
      (r.reply_markup?.inline_keyboard ?? []).flat().map((b) => ("url" in b ? (b.url ?? "") : "")),
    );
    // The catalogue button opens the catalogue Mini App directly (?startapp=
    // profiles_<ref>), not the bot's home screen (?start=ref_<ref>), and still
    // carries the referral so the sharer is credited on open (see meTrack).
    expect(urls.some((u) => /\?startapp=profiles_[a-z2-9]{8}$/.test(u))).toBe(true);
    expect(urls.every((u) => !/\?start=ref_/.test(u))).toBe(true);
  });

  it("includes the topic menu cards", async () => {
    const ids = (await inline(GIVER, "разделы")).map((r) => r.id);
    for (const id of ["cities", "premium", "evening", "check", "join", "services", "faq"]) {
      expect(ids).toContain(id);
    }
  });

  it("finds profiles by a typed query", async () => {
    const [p] = await sql()<{ id: string }[]>`
      INSERT INTO profiles (name, age, city_slug, status, private, short_intro, availability)
      VALUES ('Инлайн Тест', 25, 'moscow', 'published', false, '', 'available') RETURNING id`;
    await sql()`INSERT INTO photos (profile_id, file_name, sort_order)
      VALUES (${p.id}, 'https://cdn.example/x.jpg', 0)`;
    const { resetBrowseCache } = await import("./browse");
    resetBrowseCache();
    const res = await inline(GIVER, "инлайн");
    expect(res.some((r) => r.id === `p:${p.id}`)).toBe(true);
  });

  it("renders a readable list: profiles show who/where + a photo, service cards carry no model photo", async () => {
    const res = [
      ...(await inline(GIVER, "посты")),
      ...(await inline(GIVER, "анкеты")),
      ...(await inline(GIVER, "разделы")),
    ];
    // Profiles and system cards are articles, so the dropdown is a legible list
    // (not a wall of captionless faces). The ready-made posters go out as real
    // photo messages (type "photo") but still carry a title + description, so
    // their dropdown row stays just as legible.
    const posters = res.filter((r) => r.id.startsWith("poster:"));
    expect(res.filter((r) => !r.id.startsWith("poster:")).every((r) => r.type === "article")).toBe(
      true,
    );
    expect(posters.length).toBeGreaterThan(0);
    for (const p of posters) {
      expect(p.type).toBe("photo");
      expect(p.title && p.description).toBeTruthy();
    }
    // A profile row names the model and shows a photo preview when sent.
    const prof = res.find((r) => r.id.startsWith("p:"));
    expect(prof).toBeTruthy();
    expect(prof!.title, "name/age").toMatch(/\d/);
    expect(prof!.description, "city/availability line").toBeTruthy();
    expect(
      prof!.input_message_content?.link_preview_options?.url,
      "profile photo preview",
    ).toBeTruthy();
    // A service card ("for models & agencies") carries its own bespoke branded
    // picture, not a model's photo and not the generic logo.
    const join = res.find((r) => r.id === "join");
    expect(join).toBeTruthy();
    const joinImg = join!.input_message_content?.link_preview_options?.url ?? "";
    expect(joinImg).toContain("/promo/card/join.jpg");
  });

  it("pages through the whole catalogue on scroll, not just the first screen", async () => {
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const [p] = await sql()<{ id: string }[]>`
        INSERT INTO profiles (name, age, city_slug, status, private, short_intro, availability)
        VALUES (${`Стр ${n}`}, 23, 'moscow', 'published', false, '', 'available') RETURNING id`;
      await sql()`INSERT INTO photos (profile_id, file_name, sort_order)
        VALUES (${p.id}, ${`https://cdn.example/page${n}.jpg`}, 0)`;
    }
    const { resetBrowseCache } = await import("./browse");
    resetBrowseCache();
    const first = await inlineAt(GIVER, "анкеты", "");
    expect(first.results.filter((r) => r.id.startsWith("p:")).length).toBeGreaterThanOrEqual(6);
    // The first page promises more, and the next page is purely more profiles.
    expect(first.next_offset).toBeTruthy();
    const page2 = await inlineAt(GIVER, "анкеты", first.next_offset!);
    expect(page2.results.length).toBeGreaterThan(0);
    expect(page2.results.every((r) => r.id.startsWith("p:"))).toBe(true);
  });

  it("a category lists only concrete posts: no filter/category card that would send on tap", async () => {
    // Regression: «🟢 Свободны сегодня · N» sat at the top of «анкеты» as a
    // sendable card, so tapping what looked like a filter posted it into the chat.
    const profiles = await inline(GIVER, "анкеты");
    expect(profiles.length).toBeGreaterThan(0);
    expect(profiles.every((r) => r.id.startsWith("p:"))).toBe(true);
    const sliced = await inline(GIVER, "анкеты свободна");
    expect(sliced.length).toBeGreaterThan(0);
    expect(sliced.every((r) => r.id.startsWith("p:"))).toBe(true);
    const posts = await inline(GIVER, "посты");
    expect(posts.every((r) => r.id.startsWith("poster:"))).toBe(true);
    for (const res of [profiles, sliced, posts]) {
      expect(res.some((r) => /^(qf|cat):/.test(r.id))).toBe(false);
    }
  });

  it("opens Mini App screens via startapp deep links, not a browser URL", async () => {
    const res = await inline(GIVER, "разделы");
    const match = res.find((r) => r.id === "match");
    expect(match).toBeTruthy();
    const urls = match!.reply_markup!.inline_keyboard.flat().map((b) => b.url ?? "");
    // A t.me/...?startapp=match link opens the Mini App inside Telegram.
    expect(urls.some((u) => /t\.me\/\w+\?startapp=match/.test(u))).toBe(true);
    // Never a raw https://app/... link, which Telegram opens in a browser.
    expect(urls.every((u) => !u.startsWith(APP))).toBe(true);
  });

  it("tells a tapper of an old guest-pass card that passes are gone", async () => {
    const r = await press(7200, `ip:${GIVER}:000000000000`, "old-card");
    expect(r.show_alert).toBe(true);
    expect(String(r.text)).toMatch(/пропуск/i);
  });
});
