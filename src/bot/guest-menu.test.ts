/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";
import { Bot } from "grammy";

// The guest menu end to end without a database: what the button and /menu
// show, how "More" redraws in place, and that sections answer.
delete process.env.DATABASE_URL;

const {
  GUEST_MENU_BUTTON,
  guestMenuKeyboard,
  guestMenuReplyKeyboard,
  guestMenuText,
  guestMoreKeyboard,
  guestPersonaPickerKeyboard,
  guestPersonaPickerText,
  registerGuestMenu,
} = await import("./guest-menu");

const APP = "https://app.example";
const DAY = 86_400_000;
const until = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const buttons = (kb: { inline_keyboard: any[][] }) => kb.inline_keyboard.flat();
const callbacks = (kb: { inline_keyboard: any[][] }) =>
  buttons(kb)
    .map((b) => b.callback_data)
    .filter(Boolean);

describe("guest menu screens", () => {
  it("shows closed-catalogue access, status and the way to the concierge", () => {
    const on = guestMenuText("ru", {
      access: [{ scope: "all", expiresAt: until(10) }],
      level: "Silver",
      news: true,
    });
    expect(on).toContain("открыт <b>до ");
    expect(on).toContain("все города");
    expect(on).toContain("Silver");
    expect(on).toContain("консьерж");

    const off = guestMenuText("en", { access: [], level: null, news: false });
    expect(off).toContain("not active");

    // Expired grants don't count.
    const expired = guestMenuText("ru", {
      access: [{ scope: "all", expiresAt: until(-1) }],
      level: null,
      news: null,
    });
    expect(expired).toContain("не подключён");

    // Without a database: no status lines, just the menu.
    const bare = guestMenuText("ar", { access: null, level: null, news: null });
    expect(bare).not.toContain("🔒");
  });

  it("keeps one main Mini App entry and bot-native sections separate", () => {
    const kb = guestMenuKeyboard("ru", APP, { access: [], level: null, news: false });
    expect(callbacks(kb)).toEqual([
      "ev:start",
      "gm:club",
      "gm:browse",
      "gm:vanish",
      "gm:chats",
      "gm:more",
    ]);
    const apps = buttons(kb)
      .filter((b) => b.web_app)
      .map((b) => b.web_app.url);
    expect(apps).toEqual([`${APP}/profiles`]);
    // A newcomer gets the client menu at once; models and agencies pick a path below it.
    const fresh = guestMenuKeyboard(
      "ru",
      APP,
      { access: null, level: null, news: null },
      "client",
      true,
    );
    expect(buttons(fresh)[0].web_app.url).toBe(`${APP}/profiles`);
    expect(callbacks(fresh).at(-1)).toBe("gm:persona");
    expect(callbacks(kb)).not.toContain("gm:persona");
    const more = guestMoreKeyboard("ru", "client", false);
    expect(JSON.stringify(more)).toContain("Новые анкеты: выкл");
    const moreOn = guestMoreKeyboard("ru", "client", true);
    expect(JSON.stringify(moreOn)).toContain("Новые анкеты: вкл");

    const model = guestMenuKeyboard("ru", APP, { access: null, level: null, news: null }, "model");
    expect(callbacks(model)).toEqual(["gm:my", "gm:join", "gm:chats", "gm:more"]);
    expect(buttons(model).find((b) => b.web_app)?.web_app.url).toBe(`${APP}/studio`);

    // No app configured: the bot sections still work.
    const noApp = guestMenuKeyboard("en", "", { access: null, level: null, news: null });
    expect(buttons(noApp).some((b) => b.web_app)).toBe(false);
    expect(callbacks(noApp)).toContain("gm:club");
  });

  it("offers a localized path picker and never treats manager as a self-granted role", () => {
    for (const lang of ["ru", "en", "ar"] as const) {
      expect(guestPersonaPickerText(lang)).toContain("<b>");
      expect(callbacks(guestPersonaPickerKeyboard(lang))).toEqual([
        "gp:client",
        "gp:model",
        "gp:agency",
        "gp:manager",
      ]);
    }
  });

  it("keeps the reply keyboard to a single text button (no unsigned app button)", () => {
    for (const lang of ["ru", "en", "ar"] as const) {
      const kb = guestMenuReplyKeyboard(lang).build();
      expect(kb).toEqual([[{ text: GUEST_MENU_BUTTON[lang] }]]);
    }
  });
});

describe("guest menu in the bot", () => {
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "b", username: "b" } as any,
  });
  const calls: { method: string; payload: any }[] = [];
  let mid = 100;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: method.startsWith("send") ? { message_id: ++mid } : true } as any;
  });
  registerGuestMenu(bot, { isAdmin: (id) => id === 5, webAppUrl: APP });
  const fallthrough = vi.fn();
  bot.on("message", fallthrough);

  let upd = 1;
  const user = (id: number, lang = "ru") => ({
    id,
    is_bot: false,
    first_name: "G",
    language_code: lang,
  });
  const chat = (id: number) => ({ id, type: "private", first_name: "G" });
  const text = (from: number, t: string, lang = "ru") =>
    bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: upd,
        date: 0,
        chat: chat(from),
        from: user(from, lang),
        text: t,
        ...(t.startsWith("/")
          ? { entities: [{ type: "bot_command", offset: 0, length: t.length }] }
          : {}),
      },
    } as any);
  const press = (from: number, data: string) =>
    bot.handleUpdate({
      update_id: upd++,
      callback_query: {
        id: String(upd),
        from: user(from),
        chat_instance: "x",
        data,
        message: { message_id: 7, date: 0, chat: chat(from), text: "menu" },
      },
    } as any);
  const last = (method: string) => calls.filter((c) => c.method === method).at(-1)?.payload;

  it("opens from the button in any language and from /menu, never reaching the relay", async () => {
    await text(10, GUEST_MENU_BUTTON.ru);
    expect(last("sendMessage").text).toContain("меню");
    expect(callbacks(last("sendMessage").reply_markup)).toContain("gm:more");
    await text(11, GUEST_MENU_BUTTON.en, "en");
    expect(last("sendMessage").text).toContain("menu");
    await text(12, "/menu");
    expect(callbacks(last("sendMessage").reply_markup)).toContain("gm:club");
    expect(fallthrough).not.toHaveBeenCalled();
  });

  it("leaves /menu to the admin menu for admins", async () => {
    const before = calls.length;
    await text(5, "/menu");
    expect(calls.length).toBe(before);
    expect(fallthrough).toHaveBeenCalledTimes(1);
  });

  it("redraws in place for More and Back", async () => {
    await press(10, "gm:more");
    const more = last("editMessageText");
    expect(more.message_id).toBe(7);
    expect(callbacks(more.reply_markup)).toEqual([
      "gm:bonus",
      "gm:gift",
      "gm:news",
      "gm:recall",
      "sg:open",
      "gm:check",
      "gm:pay",
      "gm:quiet",
      "gm:persona",
      "gm:home",
    ]);
    await press(10, "gm:home");
    expect(callbacks(last("editMessageText").reply_markup)).toContain("gm:club");
  });

  it("answers each section", async () => {
    await press(10, "gm:check");
    expect(last("sendMessage").text).toContain("/check");
    await press(10, "gm:pay");
    expect(last("sendMessage").parse_mode).toBe("HTML");
    await press(10, "gm:chats");
    expect(last("sendMessage").text).toContain("недоступен");
    // Every tap is acknowledged, so Telegram's spinner stops.
    const answered = calls.filter((c) => c.method === "answerCallbackQuery").length;
    expect(answered).toBe(5);
  });
});
