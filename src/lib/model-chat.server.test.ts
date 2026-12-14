import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({
  getChat: vi.fn(),
  send: vi.fn(),
  markRead: vi.fn(),
  readId: vi.fn(),
  messages: vi.fn(),
  messagesAfter: vi.fn(),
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
  chatMessages: fakes.messages,
  chatMessagesAfter: fakes.messagesAfter,
  chatReadId: fakes.readId,
}));
vi.mock("@/server/model-chat-delivery", async (load) => ({
  ...(await load<typeof import("@/server/model-chat-delivery")>()),
  sendFromApp: fakes.send,
  sendBlockReason: async () => null,
}));

vi.mock("@/server/privacy", async (load) => ({
  ...(await load<typeof import("@/server/privacy")>()),
  getChatTtl: async () => 0,
}));

const { appChatSend, appChatThread } = await import("./model-chat.server");
const id = "00000000-0000-4000-8000-000000000001";
const chat = {
  id,
  client_tg_id: 1001,
  recipient_tg_id: 2001,
  status: "open",
  profile_name: "Fixture",
};
const send = (initData = "fixture") =>
  appChatSend({ data: { initData, chatId: id, text: "fixture message" } });

beforeEach(() => {
  vi.resetAllMocks();
  fakes.getChat.mockResolvedValue(chat);
  fakes.markRead.mockResolvedValue(undefined);
  fakes.readId.mockResolvedValue(0);
});
afterEach(() => vi.restoreAllMocks());

describe("app chat send result", () => {
  it.each([true, false])(
    "returns the archived result (delivered=%s) without marking unseen messages as read",
    async (delivered) => {
      fakes.send.mockResolvedValue({ ok: true, delivered });
      fakes.markRead.mockImplementation(() => new Promise(() => {}));
      const result = send();
      await vi.waitFor(() =>
        expect(fakes.send).toHaveBeenCalledExactlyOnceWith(chat, "client", "fixture message"),
      );
      expect(fakes.markRead).not.toHaveBeenCalled();
      await expect(result).resolves.toEqual({ ok: true, delivered });
    },
  );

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

it("keeps the read acknowledgement on a successful thread fetch", async () => {
  fakes.messages.mockResolvedValue([
    { id: 7, sender: "model", text: "fixture reply", media: null, created_at: new Date(1000) },
  ]);
  const thread = await appChatThread({ data: { initData: "fixture", chatId: id } });
  expect(thread).toMatchObject({ ok: true, messages: [{ id: 7, mine: false }] });
  expect(fakes.markRead).toHaveBeenCalledExactlyOnceWith(id, "client", 7);
  expect(fakes.messages.mock.invocationCallOrder[0]).toBeLessThan(
    fakes.markRead.mock.invocationCallOrder[0],
  );
  expect(fakes.send).not.toHaveBeenCalled();
});

it("acknowledges only the last row on an incremental page, not the live maximum", async () => {
  fakes.messagesAfter.mockResolvedValue(
    Array.from({ length: 200 }, (_, i) => ({
      id: i + 8,
      sender: "model",
      text: "fixture reply",
      media: null,
      created_at: new Date(1000),
    })),
  );
  const thread = await appChatThread({ data: { initData: "fixture", chatId: id, after: 7 } });
  expect(thread.ok && thread.messages).toHaveLength(200);
  expect(fakes.messagesAfter).toHaveBeenCalledExactlyOnceWith(id, 7);
  expect(fakes.messages).not.toHaveBeenCalled();
  expect(fakes.markRead).toHaveBeenCalledExactlyOnceWith(id, "client", 207);
});

it("does not acknowledge an empty page or use the caller's cursor as a read marker", async () => {
  fakes.messagesAfter.mockResolvedValue([]);
  const thread = await appChatThread({ data: { initData: "fixture", chatId: id, after: 999 } });
  expect(thread).toMatchObject({ ok: true, messages: [] });
  expect(fakes.markRead).not.toHaveBeenCalled();
});

it("returns an already loaded thread even when its own read marker cannot be saved", async () => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  fakes.messages.mockResolvedValue([
    { id: 7, sender: "model", text: "fixture reply", media: null, created_at: new Date(1000) },
  ]);
  fakes.markRead.mockRejectedValueOnce(new Error("private database diagnostic"));
  fakes.readId.mockResolvedValueOnce(5);
  const thread = await appChatThread({ data: { initData: "fixture", chatId: id } });
  expect(thread).toMatchObject({
    ok: true,
    chat: { peerReadId: 5 },
    messages: [{ id: 7, mine: false, text: "fixture reply" }],
  });
  expect(fakes.markRead).toHaveBeenCalledExactlyOnceWith(id, "client", 7);
  expect(log).toHaveBeenCalledExactlyOnceWith("[chat] read marker could not be saved");
  expect(fakes.send).not.toHaveBeenCalled();
});

it("does not acknowledge messages when the thread response cannot be built", async () => {
  const fault = new Error("fixture response unavailable");
  fakes.messages.mockResolvedValue([
    { id: 7, sender: "model", text: "fixture reply", media: null, created_at: new Date(1000) },
  ]);
  fakes.readId.mockRejectedValueOnce(fault);
  await expect(appChatThread({ data: { initData: "fixture", chatId: id } })).rejects.toBe(fault);
  expect(fakes.markRead).not.toHaveBeenCalled();
  expect(fakes.send).not.toHaveBeenCalled();
});

it("never reads or acknowledges a thread belonging to another actor", async () => {
  fakes.getChat.mockResolvedValueOnce({ ...chat, client_tg_id: 9999 });
  await expect(appChatThread({ data: { initData: "fixture", chatId: id } })).resolves.toEqual({
    ok: false,
    reason: "missing",
  });
  expect(fakes.messages).not.toHaveBeenCalled();
  expect(fakes.messagesAfter).not.toHaveBeenCalled();
  expect(fakes.readId).not.toHaveBeenCalled();
  expect(fakes.markRead).not.toHaveBeenCalled();
});
