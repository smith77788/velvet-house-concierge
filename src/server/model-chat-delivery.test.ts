import { afterEach, describe, expect, it, vi } from "vitest";
import { lastLinesWithin, sendFromApp, tgCall } from "./model-chat-delivery";

import type { ModelChat } from "./model-chat";

const fakes = vi.hoisted(() => ({
  remember: vi.fn(),
  archive: vi.fn(),
  direct: vi.fn(),
  fallback: vi.fn(),
  target: vi.fn(),
}));
vi.mock("./model-chat", async (original) => ({
  ...(await original<typeof import("./model-chat")>()),
  rememberChatRelay: fakes.remember,
  storeChatMessage: fakes.archive,
  responders: fakes.direct,
  fallbackResponders: fakes.fallback,
  chatTarget: fakes.target,
}));
vi.mock("./chat-client-notice", async (original) => ({
  ...(await original<typeof import("./chat-client-notice")>()),
  guestChatLocale: () => "ru",
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe("lastLinesWithin", () => {
  it("keeps only whole newest lines, so no tag or entity is cut in half", () => {
    const lines = Array.from({ length: 15 }, (_, i) => `<b>Вы:</b> ${"&amp;".repeat(50)} ${i}`);
    const body = lastLinesWithin(lines, 3000);
    expect(body.length).toBeLessThanOrEqual(3000);
    expect(body.split("\n").every((line) => line.startsWith("<b>Вы:</b> "))).toBe(true);
    expect(body.endsWith(" 14")).toBe(true);
  });

  it("returns everything when it fits, and nothing for no lines", () => {
    expect(lastLinesWithin(["a", "b"], 3000)).toBe("a\nb");
    expect(lastLinesWithin([], 3000)).toBe("");
  });
});

describe("Mini App Bot API diagnostics", () => {
  it("reports a transport failure without logging request data", async () => {
    vi.stubEnv("BOT_TOKEN", "synthetic-private-token");
    const fetch = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Transport rejected https://api.telegram.org/botsynthetic-private-token/sendMessage; synthetic-private-chat-body",
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      tgCall("sendMessage", { chat_id: 123, text: "synthetic-private-chat-body" }),
    ).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain("synthetic-private-token");
    expect(logged).not.toContain("synthetic-private-chat-body");
  });
});

describe("Mini App delivery with a missing Telegram Reply link", () => {
  const chat = {
    id: "fixture-chat",
    profile_name: "Fixture",
    profile_id: "fixture-profile",
    client_tg_id: 1001,
    recipient_tg_id: 2001,
    status: "open",
    unanswered: 0,
  } as ModelChat;

  function setup() {
    vi.stubEnv("BOT_TOKEN", "fixture-token");
    fakes.target.mockResolvedValue({ ok: true });
    fakes.direct.mockReturnValue([2001]);
    fakes.fallback.mockReturnValue([3001]);
    const fetch = vi
      .fn()
      .mockImplementation(async () => Response.json({ ok: true, result: { message_id: 401 } }));
    vi.stubGlobal("fetch", fetch);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    return { fetch, warn };
  }

  it.each(["client", "model"] as const)(
    "archives the accepted %s message once even if Reply metadata cannot be saved",
    async (side) => {
      const { fetch, warn } = setup();
      fakes.remember.mockRejectedValue(new Error("private-connection-fixture"));
      await expect(sendFromApp(chat, side, " fixture message ")).resolves.toEqual({
        ok: true,
        delivered: true,
      });
      const destination = side === "client" ? 2001 : 1001;
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetch.mock.calls[0][1].body).chat_id).toBe(destination);
      expect(fakes.fallback).not.toHaveBeenCalled();
      expect(fakes.remember).toHaveBeenCalledExactlyOnceWith(
        destination,
        401,
        chat.id,
        side === "client" ? "model" : "client",
      );
      expect(fakes.archive).toHaveBeenCalledExactlyOnceWith({
        chatId: chat.id,
        sender: side,
        text: "fixture message",
        delivered: true,
        flagged: null,
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls)).not.toContain("private-connection-fixture");
    },
  );

  it("stops fanout after acceptance without a saved Reply link", async () => {
    const { fetch } = setup();
    fakes.direct.mockReturnValue([2001, 2002]);
    fakes.remember.mockRejectedValue(new Error("reply metadata fixture"));
    await expect(sendFromApp(chat, "client", "fixture message")).resolves.toEqual({
      ok: true,
      delivered: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fakes.fallback).not.toHaveBeenCalled();
    expect(fakes.archive).toHaveBeenCalledTimes(1);
  });

  it("does not claim a history save if the archive itself fails", async () => {
    const { fetch } = setup();
    fakes.remember.mockRejectedValue(new Error("reply metadata fixture"));
    fakes.archive.mockRejectedValue(new Error("archive fixture"));
    await expect(sendFromApp(chat, "model", "fixture message")).rejects.toThrow("archive fixture");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fakes.archive).toHaveBeenCalledTimes(1);
  });

  it("retains the Reply link on a normal send", async () => {
    const { fetch, warn } = setup();
    await expect(sendFromApp(chat, "client", "fixture message")).resolves.toEqual({
      ok: true,
      delivered: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fakes.remember).toHaveBeenCalledExactlyOnceWith(2001, 401, chat.id, "model");
    expect(fakes.archive).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});
