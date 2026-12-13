import { describe, expect, it, vi } from "vitest";
import { registerRelay } from "./relay";
import type { Bot } from "grammy";

const deps = vi.hoisted(() => ({
  suggest: vi.fn(),
  settings: vi.fn(),
  context: vi.fn(),
  sent: vi.fn(async () => ({ message_id: 7 })),
  store: vi.fn(async () => {}),
}));
vi.mock("@/server/concierge-ai", () => ({ suggestReplies: deps.suggest, translateText: vi.fn() }));
vi.mock("@/server/dialogs", () => ({
  clientBrief: vi.fn(async () => ({ tg_user_id: 123, display_name: "Synthetic guest" })),
  storeMessage: deps.store,
  replyContext: deps.context,
}));
vi.mock("@/server/db", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSettings: deps.settings,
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
  deps.settings.mockReset();
  deps.context.mockReset();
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

  async function quick(phrase: string, name: string, manager = 90) {
    deps.settings.mockResolvedValue({ crm_templates: JSON.stringify([phrase]) });
    deps.context.mockResolvedValue({ name });
    const { reply } = await tap("qr:l:" + client, manager);
    const opts = reply.mock.calls[0][1] as {
      reply_markup: { inline_keyboard: Array<Array<{ callback_data: string }>> };
    };
    const callback = opts.reply_markup.inline_keyboard[0][0].callback_data;
    expect(Buffer.byteLength(callback)).toBeLessThanOrEqual(64);
    return { callback, shown: reply.mock.calls[0][0] };
  }
  return { tap, preview, quick };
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

  it("consumes an AI preview once across concurrent and repeated taps", async () => {
    const bot = setup();
    const button = await bot.preview("Send once");
    await Promise.all([bot.tap(button), bot.tap(button)]);
    await bot.tap(button);
    expect(deps.sent).toHaveBeenCalledExactlyOnceWith(123, "Send once", expect.any(Object));
    expect(deps.store).toHaveBeenCalledTimes(1);
    const fresh = await bot.preview("New explicit reply");
    await bot.tap(fresh);
    expect(deps.sent).toHaveBeenCalledTimes(2);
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

describe("manager quick reply preview binding", () => {
  it("uses the shown phrase after both the template and its context change", async () => {
    const bot = setup();
    const first = await bot.quick("First {имя}", "Original");
    expect(first.shown).toContain("First Original");
    await bot.quick("Reordered {имя}", "New", 91);
    await bot.tap(first.callback);
    expect(deps.sent).toHaveBeenCalledExactlyOnceWith(123, "First Original", expect.any(Object));
    expect(deps.store).toHaveBeenCalledWith(expect.objectContaining({ text: "First Original" }));
  });

  it("admits only one delivery for concurrent taps on the same preview", async () => {
    const bot = setup();
    const { callback } = await bot.quick("Once", "Original");
    await Promise.all([bot.tap(callback), bot.tap(callback)]);
    expect(deps.sent).toHaveBeenCalledExactlyOnceWith(123, "Once", expect.any(Object));
    expect(deps.store).toHaveBeenCalledTimes(1);
    await bot.tap(callback);
    expect(deps.sent).toHaveBeenCalledTimes(1);
    const newPreview = await bot.quick("Explicit new reply", "Original");
    await bot.tap(newPreview.callback);
    expect(deps.sent).toHaveBeenCalledTimes(2);
  });

  it("refuses a preview tapped by another authorized manager", async () => {
    const bot = setup();
    const { callback } = await bot.quick("Original", "Original");
    await bot.tap(callback, 91);
    expect(deps.sent).not.toHaveBeenCalled();
    expect(deps.store).not.toHaveBeenCalled();
  });

  it("refuses a preview opened in another bot registration", async () => {
    const original = setup();
    const otherBot = setup();
    const { callback } = await original.quick("Original", "Original");
    await otherBot.tap(callback);
    expect(deps.sent).not.toHaveBeenCalled();
    expect(deps.store).not.toHaveBeenCalled();
  });

  it("refuses a previous deployment's button and an expired preview", async () => {
    const bot = setup();
    const clock = vi.spyOn(Date, "now");
    try {
      clock.mockReturnValue(10_000);
      const { callback } = await bot.quick("Original", "Original");
      clock.mockReturnValue(10_000 + 15 * 60 * 1000);
      await bot.tap(callback);
      await bot.tap("qr:s:" + client + ":0");
      expect(deps.sent).not.toHaveBeenCalled();
      expect(deps.store).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });
});
