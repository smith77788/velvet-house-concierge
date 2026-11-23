import sharp from "sharp";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Bot, InlineKeyboard, Keyboard } from "grammy";
import {
  allowSectionArt,
  registerSectionArt,
  sectionFor,
  sectionArtUrl,
  SECTION_ART,
} from "./section-art";
import { registerScreens, resetScreens, keepMessage } from "./screen";
import { ensurePinnedAppCard, resetPinnedAppCards } from "./app-entry";

describe("section inventory", () => {
  it("ships a different usable generated image for every declared section", async () => {
    const hashes = new Set<string>();
    for (const key of SECTION_ART) {
      const bytes = await readFile(
        new URL(`../../public/bot-ui/sections/${key}-v2.jpg`, import.meta.url),
      );
      // JPEG: Telegram re-encodes photos as JPEG anyway, and a ~250 KB file
      // reaches Telegram's fetcher far faster than the old ~2 MB PNG.
      expect(bytes.subarray(0, 3).toString("hex"), key).toBe("ffd8ff");
      const { width: w = 0, height: h = 0 } = await sharp(bytes).metadata();
      expect(w / h, key).toBeGreaterThanOrEqual(2.8);
      expect(w / h, key).toBeLessThanOrEqual(3.3);
      expect(w + h, key).toBeLessThanOrEqual(10_000);
      expect(bytes.length, key).toBeLessThan(1024 * 1024);
      hashes.add(createHash("sha256").update(bytes).digest("hex"));
    }
    expect(hashes.size).toBe(SECTION_ART.length);
  });

  it("covers guest section buttons and normal start links", () => {
    for (const callback of [
      "gm:home",
      "gm:more",
      "gm:browse",
      "gm:club",
      "ev:start",
      "gm:chats",
      "gm:gift",
      "gm:bonus",
      "gm:check",
      "gm:pay",
      "gm:quiet",
      "gm:vanish",
      "sg:open",
      "gm:recall",
      "gm:persona",
      "gm:join",
      "gm:my",
      "mir:new",
    ]) {
      expect(sectionFor({ callback, admin: false }), callback).not.toBeNull();
    }
    expect(sectionFor({ text: "/start", admin: false })).toBe("start");
    expect(sectionFor({ text: "/start src_channel", admin: false })).toBe("start");
    expect(sectionFor({ text: "/start@ExampleBot ref_abc", admin: false })).toBe("start");
    expect(sectionFor({ text: "/start profile", admin: false })).toBe("request-room");
    expect(sectionFor({ text: "/start evening", admin: false })).toBe("evening");
  });

  it("does not reframe transactional links, account checks, free text or admin actions", () => {
    for (const text of [
      "hello",
      "/start manual_123",
      "/start p_123",
      "/start g_123",
      "/check @someone",
      "/refund 123",
    ]) {
      expect(sectionFor({ text, admin: false }), text).toBeNull();
    }
    for (const callback of [
      "club:bill:123:moscow",
      "dlg:reply:123",
      "qr:l:123",
      "usr:ban:123",
      "ls:buy:123",
      "mc:open:123",
    ]) {
      expect(sectionFor({ callback, admin: true }), callback).toBeNull();
    }
    expect(sectionFor({ callback: "m:status", admin: false })).toBeNull();
    expect(sectionFor({ callback: "m:status", admin: true })).toBe("admin-status");
  });

  it("covers the current admin menu and settings rooms without granting access", () => {
    for (const callback of [
      "inbox:list",
      "qr:menu",
      "m:pl:0",
      "m:ll",
      "ls:menu",
      "club:stats",
      "m:st:c",
      "m:st:b",
      "m:tx",
      "m:st:o",
      "cp:list",
      "bc:new",
      "usr:new",
      "mir:list",
      "m:st:l",
      "m:st:p",
      "sf:list",
      "bk:now",
      "m:status",
      "m:howto",
    ]) {
      expect(sectionFor({ callback, admin: true }), callback).not.toBeNull();
      expect(sectionFor({ callback, admin: false }), callback).toBeNull();
    }
  });

  it("only forms static HTTPS asset URLs without credentials or queries", () => {
    expect(sectionArtUrl("https://user:secret@example.com/app?token=x", "start")).toBe(
      "https://example.com/bot-ui/sections/start-v2.jpg",
    );
    expect(sectionArtUrl("http://example.com", "start")).toBeNull();
    expect(sectionArtUrl("", "start")).toBeNull();
  });
});

describe("illustrated navigation with real screen middleware", () => {
  let bot: Bot;
  let botId = 500;
  let nextId = 100;
  let upd = 1;
  let calls: { method: string; p: any; result: any }[];
  let failPhoto = false,
    failBody = false,
    unchanged = false,
    longMore = false;
  const chat = { id: 7, type: "private", first_name: "Guest" };
  const user = { id: 7, is_bot: false, first_name: "Guest", language_code: "ru" };
  const kb = () => new InlineKeyboard().text("Ещё", "gm:more");
  const of = (method: string) => calls.filter((c) => c.method === method);
  const deleted = () => of("deleteMessages").flatMap((c) => c.p.message_ids);
  const command = (text: string) =>
    bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: nextId++,
        date: 0,
        chat,
        from: user,
        text,
        entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }],
      },
    } as any);
  const press = (data: string, message: any) =>
    bot.handleUpdate({
      update_id: upd++,
      callback_query: {
        id: String(upd),
        from: user,
        chat_instance: "c",
        data,
        message,
      },
    } as any);

  beforeEach(() => {
    resetScreens();
    resetPinnedAppCards();
    calls = [];
    failPhoto = failBody = unchanged = longMore = false;
    bot = new Bot("1:test", {
      botInfo: { id: botId++, is_bot: true, first_name: "B", username: "bot" } as any,
    });
    bot.api.config.use(async (_prev, method, p: any) => {
      let result: any = true;
      if (method === "getChat") result = {};
      if (method.startsWith("send") || method.startsWith("editMessage")) {
        result = {
          message_id: p.message_id ?? nextId++,
          date: 0,
          chat,
          reply_markup: p.reply_markup,
        };
        if (method === "sendMessage" || method === "editMessageText") result.text = p.text;
        if (
          method === "sendPhoto" ||
          method === "editMessageMedia" ||
          method === "editMessageCaption"
        ) {
          result.photo = [{ file_id: `file-${result.message_id}`, width: 1200, height: 400 }];
          result.caption = p.caption ?? p.media?.caption;
        }
      }
      calls.push({ method, p, result });
      if (failPhoto && ["sendPhoto", "editMessageMedia"].includes(method))
        return { ok: false, error_code: 400, description: "photo unavailable" } as any;
      if (failBody && method === "sendMessage")
        return { ok: false, error_code: 400, description: "body unavailable" } as any;
      if (unchanged && method === "editMessageMedia")
        return { ok: false, error_code: 400, description: "message is not modified" } as any;
      return { ok: true, result } as any;
    });
    registerScreens(bot, {
      home: async (ctx) => {
        await ctx.reply("Menu", { reply_markup: kb() });
      },
    });
    registerSectionArt(bot, { webAppUrl: "https://app.example", isAdmin: () => false });
    bot.command("start", async (ctx) => {
      await ensurePinnedAppCard(ctx, "ru", "https://app.example");
      await ctx.reply("Welcome", { reply_markup: new Keyboard().text("☰ Меню") });
      await ctx.reply("Menu", { reply_markup: kb() });
    });
    bot.command("menu", (ctx) => ctx.reply("Menu", { reply_markup: kb() }));
    bot.command("help", (ctx) => ctx.reply("Д".repeat(2000), { reply_markup: kb() }));
    bot.command("quiet", (ctx) => ctx.reply("Quiet", { reply_markup: kb() }));
    bot.command("mirror", (ctx) =>
      ctx.reply("Persistent instructions", allowSectionArt(keepMessage({ reply_markup: kb() }))),
    );
    bot.command("paysupport", (ctx) =>
      ctx.reply("Important receipt", keepMessage({ reply_markup: kb() })),
    );
    bot.command("join", (ctx) =>
      ctx.reply("Reply to this", { reply_markup: { force_reply: true } }),
    );
    bot.callbackQuery("gm:more", (ctx) =>
      ctx.editMessageText(longMore ? "Long ".repeat(300) : "More", { reply_markup: kb() }),
    );
    bot.callbackQuery("custom:detail", (ctx) =>
      ctx.editMessageText("Detail", { reply_markup: kb() }),
    );
    bot.callbackQuery("custom:long", (ctx) =>
      ctx.editMessageText("Detail ".repeat(300), { reply_markup: kb() }),
    );
    bot.callbackQuery("gm:check", (ctx) => ctx.reply("Check instructions"));
  });

  it("illustrates /start without replacing the new pinned app card", async () => {
    await command("/start");
    const photos = of("sendPhoto");
    expect(photos).toHaveLength(2);
    const pin = photos[0].result.message_id;
    expect(photos[0].p.photo).toContain("/brand/");
    expect(photos[1].p.photo).toContain("/start-v2.jpg");
    const greeting = photos[1].result.message_id;
    const menu = of("sendMessage")[0].result.message_id;
    expect(of("pinChatMessage")[0].p.message_id).toBe(pin);
    calls = [];
    await command("/menu");
    expect(deleted()).toContain(greeting);
    expect(deleted()).toContain(menu);
    expect(deleted()).not.toContain(pin);
  });

  it("edits the image, caption and buttons together on section changes", async () => {
    await command("/menu");
    const photo = of("sendPhoto")[0].result;
    calls = [];
    await press("gm:more", photo);
    expect(of("editMessageMedia")[0].p.media).toMatchObject({ type: "photo", caption: "More" });
    expect(of("editMessageMedia")[0].p.media.media).toContain("more-v2.jpg");
    expect(of("sendPhoto")).toHaveLength(0);
    unchanged = true;
    await press("gm:more", photo);
    expect(of("sendMessage")).toHaveLength(0);
  });

  it("lets existing text-editing handlers update a photo caption even after restart", async () => {
    await command("/menu");
    const photo = of("sendPhoto")[0].result;
    resetScreens();
    calls = [];
    await press("custom:detail", photo);
    expect(of("editMessageCaption")[0].p.caption).toBe("Detail");
    expect(of("editMessageText")).toHaveLength(0);
  });

  it("keeps a route back to the menu on illustrated informational answers", async () => {
    await command("/menu");
    const old = of("sendPhoto")[0].result;
    calls = [];
    await press("gm:check", old);
    expect(of("editMessageMedia")[0].p.reply_markup.inline_keyboard[0][0]).toMatchObject({
      callback_data: "gm:home",
    });
    expect(of("editMessageMedia")[0].p.media.caption).toBe("Check instructions");
  });

  it("keeps long content complete and replaces its header and body as one screen", async () => {
    await command("/help");
    const header = of("sendPhoto")[0].result.message_id;
    const body = of("sendMessage")[0].result.message_id;
    expect(of("sendMessage")[0].p.text).toHaveLength(2000);
    calls = [];
    await command("/menu");
    expect(deleted()).toContain(header);
    expect(deleted()).toContain(body);
  });

  it("lets existing detail handlers outgrow a photo caption without losing text or buttons", async () => {
    await command("/menu");
    const old = of("sendPhoto")[0].result;
    calls = [];
    await press("custom:long", old);
    expect(of("sendMessage")[0].p.text).toHaveLength(2100);
    expect(of("sendMessage")[0].p.reply_markup.inline_keyboard).toEqual(kb().inline_keyboard);
    expect(of("editMessageText")).toHaveLength(0);
    expect(deleted()).toContain(old.message_id);
  });

  it("keeps an illustrated screen usable if sending a long detail fails", async () => {
    await command("/menu");
    const old = of("sendPhoto")[0].result;
    calls = [];
    failBody = true;
    await expect(press("custom:long", old)).rejects.toThrow("body unavailable");
    expect(deleted()).not.toContain(old.message_id);
  });

  it("replaces a photo by a grouped header plus long text on callback", async () => {
    await command("/menu");
    const old = of("sendPhoto")[0].result;
    calls = [];
    longMore = true;
    await press("gm:more", old);
    expect(of("sendMessage")[0].p.text).toHaveLength(1500);
    expect(of("sendPhoto")).toHaveLength(1);
    expect(deleted()).toContain(old.message_id);
  });

  it("cleans an orphan header after a failed body without deleting the previous screen", async () => {
    await command("/menu");
    const old = of("sendPhoto")[0].result.message_id;
    calls = [];
    failBody = true;
    await expect(command("/help")).rejects.toThrow("body unavailable");
    expect(deleted()).toContain(of("sendPhoto")[0].result.message_id);
    expect(deleted()).not.toContain(old);
  });

  it("falls back to the existing text screen if an asset cannot be sent", async () => {
    failPhoto = true;
    await command("/menu");
    expect(of("sendMessage")[0].p.text).toBe("Menu");
    expect(of("sendMessage")[0].p.reply_markup.inline_keyboard).toEqual(kb().inline_keyboard);
  });

  it("preserves opt-in persistent instructions, and leaves receipts and force replies alone", async () => {
    await command("/mirror");
    const instruction = of("sendPhoto")[0].result.message_id;
    await command("/menu");
    expect(deleted()).not.toContain(instruction);
    calls = [];
    await command("/paysupport");
    await command("/join");
    expect(of("sendPhoto")).toHaveLength(0);
    expect(of("sendMessage")).toHaveLength(2);
  });

  it("never decorates API notifications sent outside the navigation handler", async () => {
    await bot.api.sendMessage(7, "New message", { reply_markup: kb() });
    expect(of("sendPhoto")).toHaveLength(0);
    expect(of("sendMessage")[0].p.text).toBe("New message");
  });
});
