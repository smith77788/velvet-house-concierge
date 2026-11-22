import { beforeEach, describe, expect, it, vi } from "vitest";
import { InlineKeyboard, type Context } from "grammy";
import {
  addPrimaryWebApp,
  appCardCaption,
  appCardKeyboard,
  appCardPhoto,
  ensurePinnedAppCard,
  resetPinnedAppCards,
} from "./app-entry";
import { guestMenuKeyboard } from "./guest-menu";

const APP = "https://app.example.com";

function fakeCtx(pinned: unknown = undefined, chatId = 42) {
  const api = {
    getChat: vi.fn(async () => ({ id: chatId, pinned_message: pinned })),
    sendPhoto: vi.fn(async () => ({ message_id: 7 })),
    sendMessage: vi.fn(async () => ({ message_id: 8 })),
    pinChatMessage: vi.fn(async () => true),
  };
  return { ctx: { chat: { id: chatId, type: "private" }, api } as unknown as Context, api };
}

describe("app entry", () => {
  beforeEach(() => resetPinnedAppCards());

  it("colours the Mini App button so it stands out", () => {
    const kb = addPrimaryWebApp(new InlineKeyboard(), "✦ Смотреть анкеты", APP);
    expect(kb.inline_keyboard[0]).toEqual([
      { text: "✦ Смотреть анкеты", web_app: { url: APP }, style: "primary" },
    ]);
  });

  it("puts the coloured app button first in the guest menu", () => {
    const kb = guestMenuKeyboard("ru", APP, { access: null, level: null, news: null });
    expect(kb.inline_keyboard[0][0]).toMatchObject({
      text: "✦ Смотреть анкеты",
      web_app: { url: APP },
      style: "primary",
    });
    expect(kb.inline_keyboard.flat().filter((b) => b.style === "primary")).toHaveLength(1);
  });

  it("builds a pinned card with one button, brand photo and 18+", () => {
    expect(appCardKeyboard("en", APP).inline_keyboard.flat()).toHaveLength(1);
    expect(appCardPhoto(APP)).toBe(`${APP}/brand/trump-curves-og.jpg`);
    for (const l of ["ru", "en", "ar"] as const) expect(appCardCaption(l)).toContain("18+");
  });

  it("sends and quietly pins the card once per chat", async () => {
    const { ctx, api } = fakeCtx();
    expect(await ensurePinnedAppCard(ctx, "ru", APP)).toBe(true);
    expect(api.sendPhoto).toHaveBeenCalledTimes(1);
    expect(api.pinChatMessage).toHaveBeenCalledWith(42, 7, { disable_notification: true });
    expect(await ensurePinnedAppCard(ctx, "ru", APP)).toBe(false);
    expect(api.getChat).toHaveBeenCalledTimes(1);
  });

  it("leaves a chat that already has a pinned message alone", async () => {
    const { ctx, api } = fakeCtx({ message_id: 1 });
    expect(await ensurePinnedAppCard(ctx, "ru", APP)).toBe(false);
    expect(api.sendPhoto).not.toHaveBeenCalled();
    expect(api.pinChatMessage).not.toHaveBeenCalled();
  });

  it("falls back to text when the photo is refused and never throws", async () => {
    const { ctx, api } = fakeCtx();
    api.sendPhoto.mockRejectedValueOnce(new Error("wrong file"));
    expect(await ensurePinnedAppCard(ctx, "en", APP)).toBe(true);
    expect(api.pinChatMessage).toHaveBeenCalledWith(42, 8, { disable_notification: true });
    const { ctx: c2, api: a2 } = fakeCtx(undefined, 43);
    a2.getChat.mockRejectedValueOnce(new Error("boom"));
    expect(await ensurePinnedAppCard(c2, "en", APP)).toBe(false);
  });

  it("does nothing without an https app address", async () => {
    const { ctx, api } = fakeCtx();
    expect(await ensurePinnedAppCard(ctx, "ru", "")).toBe(false);
    expect(api.getChat).not.toHaveBeenCalled();
  });
});
