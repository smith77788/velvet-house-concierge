/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";
import { Bot } from "grammy";

// Regression: while the «вечер одной фразой» flow waits for the guest's
// sentence, a tap on the persistent «☰ Меню» key (Telegram sends it as plain
// text) must open the menu and end the wait — never be read as the city, the
// bug where every «☰ Меню» tap answered "В каком городе? Допишите одним словом".

vi.mock("@/server/db", async (orig) => ({
  ...(await orig<any>()),
  dbAvailable: () => true,
}));

// readEvening is the parser the flow would run on a real sentence. The guard
// must return before it: if it is ever called for a menu tap, the guard failed.
const readEvening = vi.fn(async (): Promise<any> => ({ citySlug: null, day: null }));
vi.mock("@/server/evening", async (orig) => ({
  ...(await orig<any>()),
  readEvening,
  lastCityOf: async () => null,
}));

const { registerEvening } = await import("./evening");
const { registerGuestMenu, GUEST_MENU_BUTTON } = await import("./guest-menu");

const APP = "https://app.example";
const CONTROL = [...Object.values(GUEST_MENU_BUTTON)];

function makeBot() {
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "b", username: "b" } as any,
  });
  const calls: { method: string; payload: any }[] = [];
  let mid = 100;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: method.startsWith("send") ? { message_id: ++mid } : true } as any;
  });
  // Production order: the evening wait is registered before the guest menu.
  registerEvening(bot, { isAdmin: () => false, controlTexts: CONTROL });
  registerGuestMenu(bot, { isAdmin: () => false, webAppUrl: APP });
  return { bot, calls };
}

let upd = 1;
const user = (id: number, lang = "ru") => ({
  id,
  is_bot: false,
  first_name: "G",
  language_code: lang,
});
const chat = (id: number) => ({ id, type: "private", first_name: "G" });
const send = (bot: Bot, from: number, t: string, lang = "ru") =>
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

describe("evening flow and the menu key", () => {
  it("opens the menu instead of reading «☰ Меню» as the city, and ends the wait", async () => {
    readEvening.mockClear();
    const { bot, calls } = makeBot();
    const texts = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.payload.text);

    // Enter the flow: now the bot is waiting for a one-sentence request.
    await send(bot, 10, "/evening");
    expect(texts().at(-1)).toContain("Опишите вечер одной фразой");

    // Tap the persistent menu key.
    await send(bot, 10, GUEST_MENU_BUTTON.ru);
    // The menu opened, not the city question.
    expect(texts().at(-1)).toContain("меню");
    expect(texts().join("\n")).not.toContain("В каком городе");
    // The sentence parser was never run on the button text.
    expect(readEvening).not.toHaveBeenCalled();

    // The wait is over: an ordinary message now falls through (no city prompt,
    // the parser still untouched) rather than being eaten by the evening flow.
    await send(bot, 10, "просто вопрос консьержу");
    expect(texts().join("\n")).not.toContain("В каком городе");
    expect(readEvening).not.toHaveBeenCalled();
  });

  it("still reads a real sentence after entering the flow", async () => {
    readEvening.mockClear();
    const { bot } = makeBot();
    await send(bot, 20, "/evening");
    await send(bot, 20, "завтра в девять, в Москве");
    // A genuine sentence does reach the parser.
    expect(readEvening).toHaveBeenCalledTimes(1);
  });
});
