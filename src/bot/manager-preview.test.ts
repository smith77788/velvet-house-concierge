import { describe, expect, it, vi } from "vitest";
import { registerRelay } from "./relay";
import type { Bot } from "grammy";

const deps = vi.hoisted(() => ({
  suggest: vi.fn(),
  sent: vi.fn(async () => ({ message_id: 7 })),
  store: vi.fn(async () => {}),
}));
vi.mock("@/server/concierge-ai", () => ({ suggestReplies: deps.suggest, translateText: vi.fn() }));
vi.mock("@/server/dialogs", () => ({
  clientBrief: vi.fn(async () => ({ tg_user_id: 123, display_name: "Synthetic guest" })),
  storeMessage: deps.store,
}));
vi.mock("@/server/telegram-auth", () => ({ adminIdsWith: () => [] }));
vi.mock("./guest-lang", () => ({ storedGuestLang: async () => "en" }));
vi.mock("./client-choices", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  replyKeyboardFor: async () => undefined,
  moveChoices: async () => {},
}));

const client = "11111111-1111-4111-8111-111111111111";

function setup() {
  const routes: Array<[RegExp | string, (ctx: unknown) => Promise<unknown>]> = [];
  const stub = {
    callbackQuery: (route: (typeof routes)[number][0], cb: (typeof routes)[number][1]) =>
      routes.push([route, cb]),
    on: () => {},
    command: () => {},
  };
  deps.suggest.mockReset();
  deps.sent.mockClear();
  deps.store.mockClear();
  registerRelay(
    stub as unknown as Bot,
    {
      canAnswer: async () => true,
      webAppUrl: "https://fixture.invalid",
    } as Parameters<typeof registerRelay>[1],
  );

  async function tap(data: string, manager = 90) {
    const answer = vi.fn(async (_result?: unknown) => {});
    const reply = vi.fn(async (_text: string, _opts: unknown) => ({}));
    const calls = routes.flatMap(([route, cb]) => {
      const match =
        typeof route === "string" ? (route === data ? [data] : null) : data.match(route);
      return match ? [{ cb, match }] : [];
    });
    expect(calls).toHaveLength(1);
    await calls[0].cb({
      match: calls[0].match,
      from: { id: manager, first_name: "Manager" },
      me: { id: 42, username: "fixture_bot" },
      api: { sendMessage: deps.sent },
      answerCallbackQuery: answer,
      reply,
      editMessageText: async () => {},
    });
    return { answer, reply };
  }

  async function preview(text: string, manager = 90) {
    deps.suggest.mockResolvedValueOnce([text]);
    const { reply } = await tap("ai:sg:" + client, manager);
    const opts = reply.mock.calls[0][1] as {
      reply_markup: { inline_keyboard: Array<Array<{ callback_data: string }>> };
    };
    const callback = opts.reply_markup.inline_keyboard[0][0].callback_data;
    expect(Buffer.byteLength(callback)).toBeLessThanOrEqual(64);
    return callback;
  }

  return { tap, preview };
}

describe("manager AI preview binding", () => {
  it("sends the original shown reply, not a later preview for that guest", async () => {
    const bot = setup();
    const older = await bot.preview("First preview");
    await bot.preview("Second preview", 91);
    await bot.tap(older);
    expect(deps.sent).toHaveBeenCalledWith(123, "First preview", expect.any(Object));
    expect(deps.store).toHaveBeenCalledWith(expect.objectContaining({ text: "First preview" }));
  });

  it("refuses another authorized manager's preview without attempting a send", async () => {
    const bot = setup();
    const button = await bot.preview("Private preview");
    const { answer } = await bot.tap(button, 91);
    expect(answer).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringMatching(/устарел/i) }),
    );
    expect(deps.sent).not.toHaveBeenCalled();
    expect(deps.store).not.toHaveBeenCalled();
  });

  it("refuses expired candidates and old client-index format", async () => {
    const bot = setup();
    const clock = vi.spyOn(Date, "now");
    try {
      clock.mockReturnValue(10_000);
      const button = await bot.preview("Preview before expiry");
      clock.mockReturnValue(10_000 + 15 * 60 * 1000);
      await bot.tap(button);
      await bot.tap("ai:ss:" + client + ":0");
      expect(deps.sent).not.toHaveBeenCalled();
      expect(deps.store).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });
});
