import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { InlineKeyboard, type Context } from "grammy";
import { adminIllustrationUrl, showAdminIllustration } from "./admin-illustration";

let botId = 100;
const setup = (photo = false) => {
  const ctx = {
    me: { id: botId++ },
    callbackQuery: photo ? { message: { photo: [{ file_id: "old-photo" }] } } : undefined,
    replyWithPhoto: vi.fn().mockResolvedValue({ photo: [{ file_id: "cached-photo" }] }),
    editMessageMedia: vi.fn().mockResolvedValue({ photo: [{ file_id: "cached-photo" }] }),
  };
  const screen = {
    text: "<b>Админ-меню</b>",
    kb: new InlineKeyboard().text("Настройки", "m:more"),
    image: adminIllustrationUrl("https://app.example"),
  };
  return { ctx, screen, context: ctx as unknown as Context };
};

describe("administrative illustration", () => {
  it("ships a wide PNG within Telegram's photo limits", async () => {
    const image = await readFile(new URL("../../public/bot-ui/admin-menu-v1.png", import.meta.url));
    expect(image.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    const width = image.readUInt32BE(16);
    const height = image.readUInt32BE(20);
    expect(width / height).toBe(3);
    expect(width + height).toBeLessThanOrEqual(10_000);
    expect(image.length).toBeLessThan(10 * 1024 * 1024);
  });

  it("uses a fixed HTTPS asset, with no credentials, query or application path", () => {
    expect(adminIllustrationUrl("https://user:pass@app.example/app?token=secret")).toBe(
      "https://app.example/bot-ui/admin-menu-v1.png",
    );
    for (const url of ["", "garbage", "http://localhost", "file:///etc/passwd"]) {
      expect(adminIllustrationUrl(url)).toBeUndefined();
    }
  });

  it("sends one photo with its caption and controls, then reuses Telegram's file id", async () => {
    const { ctx, screen, context } = setup();
    expect(await showAdminIllustration(context, screen, false)).toBe(true);
    expect(ctx.replyWithPhoto).toHaveBeenCalledWith(screen.image, {
      caption: screen.text,
      parse_mode: "HTML",
      reply_markup: screen.kb,
    });
    await showAdminIllustration(context, screen, false);
    expect(ctx.replyWithPhoto.mock.calls[1][0]).toBe("cached-photo");
    expect(ctx.editMessageMedia).not.toHaveBeenCalled();
  });

  it("changes a photo screen in place, including the image and buttons", async () => {
    const { ctx, screen, context } = setup(true);
    expect(await showAdminIllustration(context, screen, true)).toBe(true);
    expect(ctx.editMessageMedia).toHaveBeenCalledWith(
      {
        type: "photo",
        media: screen.image,
        caption: screen.text,
        parse_mode: "HTML",
      },
      { reply_markup: screen.kb },
    );
    expect(ctx.replyWithPhoto).not.toHaveBeenCalled();
  });

  it("an unchanged photo is success, not another message", async () => {
    const { ctx, screen, context } = setup(true);
    ctx.editMessageMedia.mockRejectedValue(new Error("Bad Request: message is not modified"));
    expect(await showAdminIllustration(context, screen, true)).toBe(true);
    expect(ctx.replyWithPhoto).not.toHaveBeenCalled();
  });

  it("sends a replacement when the old photo cannot be edited", async () => {
    const { ctx, screen, context } = setup(true);
    ctx.editMessageMedia.mockRejectedValue(new Error("message to edit not found"));
    expect(await showAdminIllustration(context, screen, true)).toBe(true);
    expect(ctx.replyWithPhoto).toHaveBeenCalledOnce();
  });

  it("falls back to text if Telegram rejects the image and forgets a stale file id", async () => {
    const { ctx, screen, context } = setup();
    await showAdminIllustration(context, screen, false);
    ctx.replyWithPhoto.mockRejectedValueOnce(new Error("wrong file identifier"));
    expect(await showAdminIllustration(context, screen, false)).toBe(false);
    await showAdminIllustration(context, screen, false);
    expect(ctx.replyWithPhoto.mock.calls[2][0]).toBe(screen.image);
  });

  it("leaves long content and missing artwork to the normal text renderer", async () => {
    const { ctx, screen, context } = setup();
    expect(await showAdminIllustration(context, { ...screen, text: "a".repeat(1025) }, false)).toBe(
      false,
    );
    expect(await showAdminIllustration(context, { ...screen, image: undefined }, false)).toBe(
      false,
    );
    expect(ctx.replyWithPhoto).not.toHaveBeenCalled();
  });
});
