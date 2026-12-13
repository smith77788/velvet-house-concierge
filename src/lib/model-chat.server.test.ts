import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({
  getChat: vi.fn(),
  send: vi.fn(),
  markRead: vi.fn(),
}));

vi.mock("@tanstack/react-start", async (load) => ({
  ...(await load<typeof import("@tanstack/react-start")>()),
  createServerFn: () => ({
    validator: (validate: (d: unknown) => unknown) => ({
      handler: (handler: (args: { data: unknown }) => unknown) => (args: { data: unknown }) =>
        handler({ data: validate(args.data) }),
    }),
  }),
}));
vi.mock("@/server/telegram-auth", async (load) => ({
  ...(await load<typeof import("@/server/telegram-auth")>()),
  resolveUser: (value: string) => (value === "fixture" ? { id: 1001 } : null),
}));
vi.mock("@/server/db", async (load) => ({
  ...(await load<typeof import("@/server/db")>()),
  dbAvailable: () => true,
}));
vi.mock("@/server/distributed-rate-limit", () => ({ allowDistributedRateLimit: async () => true }));
vi.mock("@/server/model-chat", async (load) => ({
  ...(await load<typeof import("@/server/model-chat")>()),
  getChat: fakes.getChat,
  markChatRead: fakes.markRead,
}));
vi.mock("@/server/model-chat-delivery", async (load) => ({
  ...(await load<typeof import("@/server/model-chat-delivery")>()),
  sendFromApp: fakes.send,
}));

const { appChatSend } = await import("./model-chat.server");
const id = "00000000-0000-4000-8000-000000000001";
const chat = { id, client_tg_id: 1001, recipient_tg_id: 2001, status: "open" };
const privateDetails = "private-read-marker-fixture";
const send = (initData = "fixture") =>
  appChatSend({ data: { initData, chatId: id, text: "fixture message" } });

beforeEach(() => {
  vi.resetAllMocks();
  fakes.getChat.mockResolvedValue(chat);
  fakes.markRead.mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("app chat send result", () => {
  it.each([true, false])(
    "keeps the archived success and delivered=%s when the optional read marker fails",
    async (delivered) => {
      fakes.send.mockResolvedValue({ ok: true, delivered });
      fakes.markRead.mockRejectedValue(new Error(privateDetails));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await expect(send()).resolves.toEqual({ ok: true, delivered });
      expect(fakes.send).toHaveBeenCalledExactlyOnceWith(chat, "client", "fixture message");
      expect(fakes.markRead).toHaveBeenCalledExactlyOnceWith(id, "client");
      expect(fakes.send.mock.invocationCallOrder[0]).toBeLessThan(
        fakes.markRead.mock.invocationCallOrder[0],
      );
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls)).not.toContain(privateDetails);
    },
  );

  it("still waits for the read marker after an archived send", async () => {
    fakes.send.mockResolvedValue({ ok: true, delivered: true });
    await expect(send()).resolves.toEqual({ ok: true, delivered: true });
    expect(fakes.markRead).toHaveBeenCalledExactlyOnceWith(id, "client");
  });

  it("preserves explicit delivery refusal and never acknowledges the thread", async () => {
    const result = { ok: false, error: "fixture closed", code: "closed" };
    fakes.send.mockResolvedValue(result);
    await expect(send()).resolves.toEqual(result);
    expect(fakes.markRead).not.toHaveBeenCalled();
  });

  it("does not turn an unknown archive outcome into success", async () => {
    const fault = new Error("archive-fixture");
    fakes.send.mockRejectedValue(fault);
    await expect(send()).rejects.toBe(fault);
    expect(fakes.markRead).not.toHaveBeenCalled();
  });

  it("does not look up a chat or send without authenticated identity", async () => {
    await expect(send("invalid")).resolves.toMatchObject({ ok: false, code: "signin" });
    expect(fakes.getChat).not.toHaveBeenCalled();
    expect(fakes.send).not.toHaveBeenCalled();
    expect(fakes.markRead).not.toHaveBeenCalled();
  });
});
