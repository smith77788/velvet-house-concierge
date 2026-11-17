/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from "vitest";
import { Bot, InlineKeyboard } from "grammy";
import { keepMessage, registerScreens, resetScreens } from "./screen";

// One live screen per chat: navigation redraws one message in place.
describe("one live screen", () => {
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "b", username: "b" } as any,
  });
  const calls: { method: string; payload: any }[] = [];
  let nextId = 100;
  let failEdit = false;
  let mediaError = "";
  let failPhoto = false;
  bot.api.config.use(async (_prev, method, payload: any) => {
    calls.push({ method, payload });
    if (method === "editMessageMedia" && mediaError) {
      return { ok: false, error_code: 400, description: mediaError };
    }
    if (method === "sendPhoto" && failPhoto) {
      return { ok: false, error_code: 400, description: "photo unavailable" };
    }
    if (method === "editMessageText" && failEdit) {
      return { ok: false, error_code: 400, description: "Bad Request: message can't be edited" };
    }
    if (method.startsWith("send")) return { ok: true, result: { message_id: nextId++ } } as any;
    if (method.startsWith("edit")) {
      return { ok: true, result: { message_id: payload.message_id, text: payload.text } } as any;
    }
    return { ok: true, result: true } as any;
  });
  let homes = 0;
  registerScreens(bot, {
    home: async () => {
      homes++;
    },
  });

  const menu = () => new InlineKeyboard().text("Каталог", "x:catalog");
  bot.command("menu", (ctx) => ctx.reply("Меню", { reply_markup: menu() }));
  bot.callbackQuery("x:catalog", (ctx) =>
    ctx.reply("Каталог", { reply_markup: new InlineKeyboard().text("Назад", "x:menu") }),
  );
  bot.callbackQuery("x:info", (ctx) => ctx.reply("Просто текст"));
  bot.callbackQuery("x:long", (ctx) => ctx.reply("Д".repeat(1100)));
  bot.callbackQuery("m:direct", (ctx) =>
    ctx.editMessageMedia(
      { type: "photo", media: "new-photo", caption: "Настройки" },
      { reply_markup: menu() },
    ),
  );
  bot.callbackQuery("x:photo", (ctx) =>
    ctx.replyWithPhoto("file-id", { caption: "Карточка", reply_markup: menu() }),
  );
  bot.callbackQuery("x:keep", (ctx) => ctx.reply("Ссылка", keepMessage({ reply_markup: menu() })));
  bot.callbackQuery("lead:ok", (ctx) => ctx.reply("Готово"));
  bot.on("message:successful_payment", (ctx) => ctx.reply("Оплачено", { reply_markup: menu() }));

  let upd = 1;
  const from = { id: 10, is_bot: false, first_name: "G", language_code: "ru" };
  const chat = { id: 10, type: "private", first_name: "G" };
  const command = (text: string, message_id = 1) =>
    bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id,
        date: 0,
        chat,
        from,
        text,
        entities: [{ type: "bot_command", offset: 0, length: text.length }],
      },
    } as any);
  const press = (data: string, message: any) =>
    bot.handleUpdate({
      update_id: upd++,
      callback_query: { id: String(upd), from, chat_instance: "x", data, message },
    } as any);
  const textMsg = (id: number, text = "Меню") => ({
    message_id: id,
    date: 0,
    chat,
    text,
    reply_markup: menu(),
  });
  const of = (method: string) => calls.filter((c) => c.method === method);

  beforeEach(() => {
    calls.length = 0;
    failEdit = false;
    mediaError = "";
    failPhoto = false;
    homes = 0;
    resetScreens();
  });

  const photoMsg = (id: number) => ({
    message_id: id,
    date: 0,
    chat,
    photo: [{ file_id: "old-photo", file_unique_id: "old", width: 1200, height: 400 }],
    caption: "Админ-меню",
    caption_entities: [{ type: "bold", offset: 0, length: 10 }],
    reply_markup: menu(),
  });

  it("a short plain answer replaces a photo caption and Back restores the photo screen", async () => {
    await command("/menu");
    const id = nextId - 1;
    calls.length = 0;
    await press("x:info", photoMsg(id));
    expect(of("sendMessage")).toHaveLength(0);
    expect(of("editMessageCaption")[0].payload).toMatchObject({
      message_id: id,
      caption: "Просто текст",
      reply_markup: { inline_keyboard: [[{ text: "← Назад", callback_data: "scr:back" }]] },
    });
    await press("scr:back", photoMsg(id));
    expect(of("editMessageMedia")[0].payload.media).toMatchObject({
      type: "photo",
      media: "old-photo",
      caption: "Админ-меню",
      caption_entities: photoMsg(id).caption_entities,
    });
    expect(homes).toBe(0);
  });

  it("long photo answers stay whole and Back can restore the original image", async () => {
    await command("/menu");
    const oldId = nextId - 1;
    calls.length = 0;
    await press("x:long", photoMsg(oldId));
    expect(of("editMessageCaption")).toHaveLength(0);
    expect(of("sendMessage")[0].payload.text).toHaveLength(1100);
    expect(of("deleteMessages")[0].payload.message_ids).toContain(oldId);
    const newId = nextId - 1;
    mediaError = "message cannot be edited";
    await press("scr:back", textMsg(newId));
    expect(of("sendPhoto")[0].payload.photo).toBe("old-photo");
    expect(of("deleteMessages").at(-1)!.payload.message_ids).toContain(newId);
  });

  it("photo-to-photo edits which are not modified do not send duplicates", async () => {
    await command("/menu");
    const id = nextId - 1;
    calls.length = 0;
    mediaError = "Bad Request: message is not modified";
    await press("x:photo", photoMsg(id));
    expect(of("editMessageMedia")).toHaveLength(1);
    expect(of("sendPhoto")).toHaveLength(0);
    expect(of("deleteMessages")).toHaveLength(0);
  });

  it("a directly edited navigation screen is tracked again after restart", async () => {
    await press("m:direct", photoMsg(80));
    await command("/menu");
    expect(of("deleteMessages").at(-1)!.payload.message_ids).toContain(80);
  });

  it("does not remove the old screen if sending a new photo fails", async () => {
    await command("/menu");
    const id = nextId - 1;
    calls.length = 0;
    failPhoto = true;
    await expect(press("x:photo", textMsg(id))).rejects.toThrow("photo unavailable");
    expect(of("deleteMessages")).toHaveLength(0);
  });

  it("a photo becoming a text menu replaces only the previous screen", async () => {
    await command("/menu");
    const id = nextId - 1;
    calls.length = 0;
    await press("x:catalog", photoMsg(id));
    expect(of("sendMessage")[0].payload.text).toBe("Каталог");
    expect(of("deleteMessages")[0].payload.message_ids).toEqual([id]);
    expect(of("editMessageCaption")).toHaveLength(0);
  });

  it("kept replies from a photo stay outside the screen lifecycle", async () => {
    await command("/menu");
    const id = nextId - 1;
    calls.length = 0;
    await press("x:keep", photoMsg(id));
    const keptId = nextId - 1;
    expect(of("editMessageCaption")).toHaveLength(0);
    expect(of("deleteMessages")).toHaveLength(0);
    await command("/menu", 2);
    expect(of("deleteMessages").at(-1)!.payload.message_ids).toContain(id);
    expect(of("deleteMessages").at(-1)!.payload.message_ids).not.toContain(keptId);
  });

  it("a command sends a new screen and removes the old one with the command", async () => {
    await command("/menu", 1);
    const first = of("sendMessage")[0].payload;
    expect(first.text).toBe("Меню");
    await Promise.resolve();
    expect(of("deleteMessages")[0].payload.message_ids).toEqual([1]);

    await command("/menu", 2);
    await Promise.resolve();
    expect(of("sendMessage")).toHaveLength(2);
    expect(of("deleteMessages")[1].payload.message_ids).toEqual([nextId - 2, 2]);
  });

  it("a tap redraws the tapped screen in place", async () => {
    await command("/menu", 1);
    const id = nextId - 1;
    calls.length = 0;
    await press("x:catalog", textMsg(id));
    expect(of("sendMessage")).toHaveLength(0);
    const edit = of("editMessageText")[0].payload;
    expect(edit).toMatchObject({ message_id: id, text: "Каталог" });
  });

  it("a plain answer gets a back button that restores the screen", async () => {
    await command("/menu", 1);
    const id = nextId - 1;
    calls.length = 0;
    await press("x:info", textMsg(id));
    const edit = of("editMessageText")[0].payload;
    expect(edit.text).toBe("Просто текст");
    expect(edit.reply_markup.inline_keyboard[0][0].callback_data).toBe("scr:back");

    calls.length = 0;
    await press("scr:back", textMsg(id, "Просто текст"));
    expect(of("editMessageText")[0].payload).toMatchObject({ message_id: id, text: "Меню" });
    expect(homes).toBe(0);

    await press("scr:back", textMsg(id, "Меню"));
    expect(homes).toBe(1);
  });

  it("text turning into a photo sends the photo and deletes the text", async () => {
    await command("/menu", 1);
    const id = nextId - 1;
    calls.length = 0;
    await press("x:photo", textMsg(id));
    await Promise.resolve();
    expect(of("sendPhoto")).toHaveLength(1);
    expect(of("deleteMessages")[0].payload.message_ids).toContain(id);
  });

  it("an edit Telegram refuses falls back to a new message", async () => {
    await command("/menu", 1);
    const id = nextId - 1;
    calls.length = 0;
    failEdit = true;
    await press("x:catalog", textMsg(id));
    await Promise.resolve();
    expect(of("sendMessage")[0].payload.text).toBe("Каталог");
    expect(of("deleteMessages")[0].payload.message_ids).toContain(id);
  });

  it("leaves notifications, kept messages and payments alone", async () => {
    await press("lead:ok", textMsg(55, "Новая заявка"));
    expect(of("editMessageText")).toHaveLength(0);
    expect(of("sendMessage")[0].payload.text).toBe("Готово");

    await command("/menu", 1);
    const id = nextId - 1;
    calls.length = 0;
    await press("x:keep", textMsg(id));
    expect(of("editMessageText")).toHaveLength(0);
    expect(of("deleteMessages")).toHaveLength(0);

    calls.length = 0;
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: 9,
        date: 0,
        chat,
        from,
        successful_payment: { currency: "XTR", total_amount: 1, invoice_payload: "p" },
      },
    } as any);
    await Promise.resolve();
    expect(of("sendMessage")).toHaveLength(1);
    expect(of("deleteMessages")).toHaveLength(0);
  });
});
