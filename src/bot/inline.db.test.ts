import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Inline results (@bot in any chat) against a real Postgres, Telegram faked.
// Guest passes are switched off, so the pass card is gone; what remains is the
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
      reply_markup?: { inline_keyboard: { callback_data?: string; url?: string }[][] };
    }>;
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

  it("offers no guest-pass card any more, but always a recommendation with the ref link", async () => {
    const res = await inline(7100);
    expect(res.some((r) => r.id === "pass")).toBe(false);
    const rec = res.find((r) => r.id === "rec:1");
    expect(rec).toBeTruthy();
    const urls = rec!.reply_markup!.inline_keyboard.flat().map((b) => b.url ?? "");
    expect(urls.some((u) => /start=ref_/.test(u))).toBe(true);
  });

  it("includes the topic menu cards", async () => {
    const ids = (await inline(GIVER)).map((r) => r.id);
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

  it("dresses the menu cards in real profile photos, not the brand logo", async () => {
    // Several published profiles with distinct external-URL covers. The
    // recommendation and topic cards must wear a real photo, not the og.jpg
    // logo — the bug that filled the grid with repeated logos.
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const [p] = await sql()<{ id: string }[]>`
        INSERT INTO profiles (name, age, city_slug, status, private, short_intro, availability)
        VALUES (${`Меню ${n}`}, 24, 'moscow', 'published', false, '', 'available') RETURNING id`;
      await sql()`INSERT INTO photos (profile_id, file_name, sort_order)
        VALUES (${p.id}, ${`https://cdn.example/menu${n}.jpg`}, 0)`;
    }
    const { resetBrowseCache } = await import("./browse");
    resetBrowseCache();
    const res = (await inline(GIVER)) as Array<{ id: string; photo_url?: string }>;
    const menu = res.filter((r) => ["rec:1", "cities", "services", "faq"].includes(r.id));
    expect(menu.length).toBeGreaterThan(0);
    for (const c of menu) {
      expect(c.photo_url, `${c.id} image`).toBeTruthy();
      expect(c.photo_url, `${c.id} image`).not.toMatch(/og\.jpg/);
    }
    // And different cards do not all repeat the very same photo.
    const distinct = new Set(menu.map((c) => c.photo_url));
    expect(distinct.size).toBeGreaterThan(1);
  });

  it("tells a tapper of an old guest-pass card that passes are gone", async () => {
    const r = await press(7200, `ip:${GIVER}:000000000000`, "old-card");
    expect(r.show_alert).toBe(true);
    expect(String(r.text)).toMatch(/пропуск/i);
  });
});
