import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ready: true,
  session: null as { id: number } | null,
  find: vi.fn(async (_id: number): Promise<string | null> => "client-a"),
  summary: vi.fn(async () => ({ unread: 3, lastMessage: null })),
  thread: vi.fn(async () => ({ messages: [], hasMore: false })),
  read: vi.fn(async () => {}),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    validator: (validate: (d: unknown) => unknown) => ({
      handler: (handler: (args: { data: unknown }) => unknown) => (args: { data: unknown }) =>
        handler({ data: validate(args.data) }),
    }),
  }),
}));
vi.mock("@tanstack/react-start/server", () => ({ getCookie: () => "cookie" }));
vi.mock("@/server/db", () => ({ dbAvailable: () => state.ready }));
vi.mock("@/server/crm", () => ({ findClientIdByTg: state.find }));
vi.mock("@/server/client-session", () => ({
  SESSION_COOKIE: "s",
  readSession: () => state.session,
}));
vi.mock("@/server/telegram-auth", () => ({
  verifyInitData: (s: string) => (s === "valid" ? { id: 11 } : null),
  resolveUser: (s: string) => (s ? (s === "valid" ? { id: 11 } : null) : state.session),
}));
vi.mock("@/server/manager-chat", () => ({
  managerChatSummary: state.summary,
  managerChatMessages: state.thread,
  markManagerChatRead: state.read,
}));

const { getManagerChatSummary, getManagerChatThread, readManagerChat, managerReadInput } =
  await import("./manager-chat.server");

beforeEach(() => {
  vi.clearAllMocks();
  state.ready = true;
  state.session = null;
  state.find.mockResolvedValue("client-a");
});

describe("manager chat identity and read boundaries", () => {
  it("does not query private messages for an anonymous or invalid Telegram launch", async () => {
    expect(await getManagerChatSummary({ data: { initData: "forged" } })).toMatchObject({
      signedIn: false,
      unread: 0,
    });
    expect(await getManagerChatThread({ data: { initData: "" } })).toMatchObject({
      signedIn: false,
      messages: [],
    });
    expect(state.find).not.toHaveBeenCalled();
    expect(state.summary).not.toHaveBeenCalled();
    expect(state.thread).not.toHaveBeenCalled();
    await expect(
      readManagerChat({ data: { initData: "forged", messageIds: ["1"] } }),
    ).rejects.toThrow("UNAUTHORIZED");
    expect(state.read).not.toHaveBeenCalled();
  });

  it("does not fall back to a website session after a forged Telegram launch", async () => {
    state.session = { id: 22 };
    expect(await getManagerChatSummary({ data: { initData: "forged" } })).toMatchObject({
      signedIn: false,
      unread: 0,
    });
    expect(state.find).not.toHaveBeenCalled();
  });

  it("uses the signed identity for listing and opening without marking anything read", async () => {
    await getManagerChatSummary({ data: { initData: "valid" } });
    await getManagerChatThread({ data: { initData: "valid", before: "80" } });
    expect(state.find).toHaveBeenCalledWith(11);
    expect(state.summary).toHaveBeenCalledWith("client-a");
    expect(state.thread).toHaveBeenCalledWith("client-a", "80");
    expect(state.read).not.toHaveBeenCalled();
  });

  it("supports website sessions and scopes acknowledgements to the owner", async () => {
    state.session = { id: 22 };
    await readManagerChat({ data: { initData: "", messageIds: ["2", "3"] } });
    expect(state.find).toHaveBeenCalledWith(22);
    expect(state.read).toHaveBeenCalledWith("client-a", ["2", "3"]);
  });

  it("returns an empty new conversation and tolerates an account without a CRM row", async () => {
    state.find.mockResolvedValue(null);
    expect(await getManagerChatThread({ data: { initData: "valid" } })).toMatchObject({
      signedIn: true,
      messages: [],
      hasMore: false,
    });
    await readManagerChat({ data: { initData: "valid", messageIds: ["1"] } });
    expect(state.read).not.toHaveBeenCalled();
  });

  it("does not acknowledge messages when storage is unavailable", async () => {
    state.ready = false;
    expect(await getManagerChatSummary({ data: { initData: "valid" } })).toMatchObject({
      dbReady: false,
    });
    await expect(
      readManagerChat({ data: { initData: "valid", messageIds: ["1"] } }),
    ).rejects.toThrow("NO_DB");
    expect(state.read).not.toHaveBeenCalled();
  });

  it("keeps bigint IDs exact and rejects malformed or oversized acknowledgement batches", () => {
    expect(managerReadInput.safeParse({ messageIds: ["9007199254740993"] }).success).toBe(true);
    for (const id of ["0", "-1", "abc", "1.5", "9223372036854775808"])
      expect(managerReadInput.safeParse({ messageIds: [id] }).success).toBe(false);
    expect(managerReadInput.safeParse({ messageIds: Array(501).fill("1") }).success).toBe(false);
  });
});
