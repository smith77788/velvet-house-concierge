/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Bot } from "grammy";

// Profiles as photo cards in the chat, with the database faked.
const store = vi.hoisted(() => ({ profiles: [] as any[], photos: [] as any[] }));
vi.mock("@/server/db", () => ({
  dbAvailable: () => true,
  listProfiles: async () => store.profiles.filter((p) => p.status === "published" && !p.private),
  listPhotosFor: async (ids: string[]) => store.photos.filter((p) => ids.includes(p.profile_id)),
}));

const chats = vi.hoisted(() => ({ opened: [] as string[] }));
vi.mock("@/server/model-chat", () => ({
  listChatFlags: async (ids: string[]) =>
    new Map(ids.map((id) => [id, { chat: id === "a", contacts: null }])),
}));
vi.mock("./model-chat", () => ({
  openFromProfile: async (_ctx: unknown, id: string) => {
    chats.opened.push(id);
  },
}));

const {
  buildDeck,
  cardCaption,
  cityCounts,
  photoUrl,
  registerBrowse,
  resetBrowseCache,
  publicProfileAvailable,
  sendProfileCard,
} = await import("./browse");

const APP = "https://app.example";
const profile = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Name ${id}`,
  age: 24,
  city_slug: "moscow",
  short_intro: "Тёплая и внимательная",
  availability: "available",
  status: "published",
  private: false,
  updated_at: new Date().toISOString(),
  top_until: null,
  price_from: null,
  price_currency: null,
  price_unit: null,
  ...over,
});

beforeEach(() => {
  store.profiles = [
    profile("a", { top_until: new Date(Date.now() + 864e5).toISOString() }),
    profile("b", {
      price_from: 30000,
      price_currency: "RUB",
      price_unit: "hour",
      availability: "limited",
    }),
    profile("c", { city_slug: "dubai" }),
    profile("nophoto"),
    profile("closed", { private: true }),
  ];
  store.photos = [
    { profile_id: "a", file_name: "a2.jpg", sort_order: 2 },
    { profile_id: "a", file_name: "a1.jpg", sort_order: 1 },
    { profile_id: "b", file_name: "https://cdn.example/b.jpg", sort_order: 0 },
    { profile_id: "c", file_name: "c.jpg", sort_order: 0 },
    { profile_id: "closed", file_name: "x.jpg", sort_order: 0 },
  ];
  resetBrowseCache();
});

describe("browse deck", () => {
  it("keeps public profiles with a cover, first photo as the cover", () => {
    const deck = buildDeck(store.profiles, store.photos);
    expect(deck.map((c) => [c.profile.id, c.cover])).toEqual([
      ["a", "a1.jpg"],
      ["b", "https://cdn.example/b.jpg"],
      ["c", "c.jpg"],
    ]);
    expect(cityCounts(deck)).toEqual([
      { slug: "moscow", count: 2 },
      { slug: "dubai", count: 1 },
    ]);
  });

  it("builds fetchable photo URLs and a caption with status, price and position", () => {
    expect(photoUrl("a1.jpg", APP)).toBe(`${APP}/uploads/a1.jpg?w=960`);
    expect(photoUrl("https://cdn.example/b.jpg", "")).toBe("https://cdn.example/b.jpg");
    expect(photoUrl("a1.jpg", "")).toBeNull();
    const [a, b] = buildDeck(store.profiles, store.photos);
    const ca = cardCaption(a, "ru", 0, 2);
    expect(ca).toContain("<b>Name a</b>, 24 · Москва · ✦ ТОП");
    expect(ca).toContain("Тёплая и внимательная");
    expect(ca).toContain("Свободна");
    expect(ca).toContain("1 / 2");
    expect(cardCaption(b, "en", 1, 2)).toContain("By appointment · from 30,000 ₽");
    // Owner text is Russian: not shown to English guests.
    expect(cardCaption(b, "en", 1, 2)).not.toContain("Тёплая");
  });
});

describe("browse in the bot", () => {
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "b", username: "b" } as any,
  });
  const calls: { method: string; payload: any }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: method.startsWith("send") ? { message_id: 9 } : true } as any;
  });
  registerBrowse(bot, { webAppUrl: APP });

  let upd = 1;
  const from = { id: 10, is_bot: false, first_name: "G", language_code: "ru" };
  const chat = { id: 10, type: "private", first_name: "G" };
  const press = (data: string) =>
    bot.handleUpdate({
      update_id: upd++,
      callback_query: {
        id: String(upd),
        from,
        chat_instance: "x",
        data,
        message: { message_id: 9, date: 0, chat, text: "x" },
      },
    } as any);
  const last = (method: string) => calls.filter((c) => c.method === method).at(-1)?.payload;
  const callbacks = (kb: any) =>
    kb.inline_keyboard
      .flat()
      .map((b: any) => b.callback_data)
      .filter(Boolean);

  it("offers cities with counts, then leafs through protected photo cards", async () => {
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: 1,
        date: 0,
        chat,
        from,
        text: "/browse",
        entities: [{ type: "bot_command", offset: 0, length: 7 }],
      },
    } as any);
    const picker = last("sendMessage");
    expect(picker.text).toContain("Анкеты прямо в чате");
    expect(JSON.stringify(picker.reply_markup)).toContain("Москва · 2");
    expect(callbacks(picker.reply_markup)).toEqual([
      "gb:moscow:0:0:n",
      "gb:dubai:0:0:n",
      "gb:all:0:0:n",
    ]);

    await press("gb:moscow:0:0:n");
    const card = last("sendPhoto");
    expect(card.photo).toBe(`${APP}/uploads/a1.jpg?w=960`);
    expect(card.protect_content).toBe(true);
    expect(card.caption).toContain("Name a");
    // Model a has two photos → an album row; two Moscow cards → a nav row;
    // then chat, then the free / top / new filter toggles.
    expect(callbacks(card.reply_markup)).toEqual([
      "gb:moscow:0:1",
      "gb:moscow:0:0",
      "gb:moscow:0:1",
      "gb:moscow:1:0",
      "gb:moscow:0:0",
      "gb:moscow:1:0",
      "gc:a",
      "gb:moscow:0:0:f",
      "gb:moscow:0:0:t",
      "gb:moscow:0:0:r",
      "gb:home",
    ]);
    const apps = card.reply_markup.inline_keyboard
      .flat()
      .filter((b: any) => b.web_app)
      .map((b: any) => b.web_app.url);
    expect(apps).toEqual([`${APP}/profiles/a`, `${APP}/book/a`]);

    // Flip to the second photo of the same model: the album counter moves.
    await press("gb:moscow:0:1");
    const album = last("editMessageMedia");
    expect(album.media.media).toBe(`${APP}/uploads/a2.jpg?w=960`);
    expect(album.media.caption).toContain("1 / 2"); // still the first card

    await press("gb:moscow:1");
    const edit = last("editMessageMedia");
    expect(edit.message_id).toBe(9);
    expect(edit.media.media).toBe("https://cdn.example/b.jpg");
    expect(edit.media.caption).toContain("2 / 2");
  });

  it("never shows closed or photo-less profiles, and handles an emptied city", async () => {
    await press("gb:all:0:0:n");
    expect(last("sendPhoto").caption).toContain("1 / 3");
    const sent = JSON.stringify(calls);
    expect(sent).not.toContain("Name closed");
    expect(sent).not.toContain("Name nophoto");

    store.profiles = store.profiles.filter((p) => p.city_slug !== "dubai");
    resetBrowseCache();
    await press("gb:dubai:0");
    expect(last("sendMessage").text).toContain("нет");
  });

  it("filters to available profiles and opens the anonymous chat", async () => {
    await press("gb:moscow:0:0:f");
    const filtered = last("editMessageMedia");
    expect(filtered.media.caption).toContain("1 / 1");
    // Only model a (available) remains; the free toggle now carries no "f".
    expect(callbacks(filtered.reply_markup)).toEqual([
      "gb:moscow:0:1:f",
      "gb:moscow:0:0:f",
      "gb:moscow:0:1:f",
      "gc:a",
      "gb:moscow:0:0",
      "gb:moscow:0:0:ft",
      "gb:moscow:0:0:fr",
      "gb:home",
    ]);

    // Nobody matches the filter in the city: offer to reset it.
    store.profiles = store.profiles.map((p) => ({ ...p, availability: "limited" }));
    resetBrowseCache();
    await press("gb:moscow:0:0:f");
    expect(last("sendMessage").text).toContain("С этими фильтрами сейчас никого");
    expect(callbacks(last("sendMessage").reply_markup)).toEqual(["gb:moscow:0:0:n", "gb:home"]);

    await press("gc:11111111-2222-3333-4444-555555555555");
    expect(chats.opened).toEqual(["11111111-2222-3333-4444-555555555555"]);
  });

  it("shows a shared profile as a card, and leaves closed ones to the app", async () => {
    const results: boolean[] = [];
    bot.command("card", async (ctx) => {
      results.push(
        await sendProfileCard(ctx, APP, String(ctx.match), "С вами поделились анкетой."),
      );
    });
    const cmd = (arg: string) =>
      bot.handleUpdate({
        update_id: upd++,
        message: {
          message_id: 1,
          date: 0,
          chat,
          from,
          text: `/card ${arg}`,
          entities: [{ type: "bot_command", offset: 0, length: 5 }],
        },
      } as any);
    await cmd("b");
    const card = last("sendPhoto");
    expect(card.caption.startsWith("<i>С вами поделились анкетой.</i>")).toBe(true);
    expect(card.caption).toContain("Name b");
    // A shared link now opens the full browser: b is the 2nd of 2 Moscow cards.
    expect(card.caption).toContain("2 / 2");
    expect(card.protect_content).toBe(true);
    // Full card controls: card nav (b has one photo → no album) + filters.
    expect(callbacks(card.reply_markup)).toEqual([
      "gb:moscow:0:0",
      "gb:moscow:1:0",
      "gb:moscow:0:0",
      "gb:moscow:0:0:f",
      "gb:moscow:0:0:t",
      "gb:moscow:0:0:r",
      "gb:home",
    ]);

    await cmd("closed");
    await cmd("nophoto");
    expect(results).toEqual([true, false, false]);
  });

  it("keeps old published profiles open but never closed ones", async () => {
    expect(await publicProfileAvailable("a")).toBe(true);
    store.profiles = store.profiles.map((p) =>
      p.id === "a" ? { ...p, updated_at: new Date(Date.now() - 90 * 86_400_000).toISOString() } : p,
    );
    resetBrowseCache();
    expect(await publicProfileAvailable("a")).toBe(true);
    expect(await publicProfileAvailable("closed")).toBe(false);
  });
});
