import { describe, expect, it, vi } from "vitest";
import { registerRelay } from "./relay";
import { resetChoices } from "./client-choices";
import type { Bot } from "grammy";
import { answeringNow, clearAnswering, markAnswering } from "@/server/answering";

const deps = vi.hoisted(() => ({
  suggest: vi.fn(),
  settings: vi.fn(),
  context: vi.fn(),
  sent: vi.fn(async () => ({ message_id: 7 })),
  store: vi.fn(async () => {}),
  admins: vi.fn((): number[] => []),
  keyboard: vi.fn<() => unknown>(() => undefined),
}));
vi.mock("@/server/concierge-ai", () => ({ suggestReplies: deps.suggest, translateText: vi.fn() }));
vi.mock("@/server/dialogs", () => ({
  clientBrief: vi.fn(async () => ({ tg_user_id: 123, display_name: "Synthetic guest" })),
  clientForRelay: vi.fn(async () => ({
    id: client,
    tg_user_id: 123,
    display_name: "Synthetic guest",
  })),
  storeMessage: deps.store,
  replyContext: deps.context,
}));
vi.mock("@/server/db", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSettings: deps.settings,
  dbAvailable: () => true,
}));
vi.mock("@/server/telegram-auth", () => ({ adminIdsWith: deps.admins }));
vi.mock("./guest-lang", () => ({ storedGuestLang: async () => "en" }));
vi.mock("./client-choices", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  replyKeyboardFor: async () => deps.keyboard(),
  moveChoices: async () => {},
}));

const client = "11111111-1111-4111-8111-111111111111";

function setup() {
  const routes: Array<[RegExp | string, (ctx: unknown) => Promise<unknown>]> = [];
  const messageRoutes: Array<(ctx: unknown, next: () => void) => Promise<unknown>> = [];
  const stub = {
    callbackQuery: (route: (typeof routes)[number][0], cb: (typeof routes)[number][1]) =>
      routes.push([route, cb]),
    on: (route: string, cb: (typeof messageRoutes)[number]) => {
      if (route === "message") messageRoutes.push(cb);
    },
    command: () => {},
  };
  deps.suggest.mockReset();
  deps.settings.mockReset();
  deps.context.mockReset();
  deps.sent.mockReset().mockResolvedValue({ message_id: 7 });
  deps.store.mockClear();
  deps.admins.mockReset().mockReturnValue([]);
  resetChoices();
  deps.keyboard.mockReset().mockReturnValue(undefined);
  registerRelay(
    stub as unknown as Bot,
    {
      canAnswer: async () => true,
      webAppUrl: "https://fixture.invalid",
    } as Parameters<typeof registerRelay>[1],
  );

  async function tap(
    data: string,
    manager = 90,
    guestChat?: number,
    source?: unknown,
    edit: () => Promise<void> = async () => {},
  ) {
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
      ...(guestChat !== undefined ? { chat: { type: "private", id: guestChat } } : {}),
      callbackQuery: { data, message: source },
      editMessageReplyMarkup: edit,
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
  async function direct() {
    const reply = vi.fn(async (_text: string, _opts?: unknown) => ({}));
    await messageRoutes[0](
      {
        from: { id: 90, first_name: "Manager" },
        chat: { id: 90, type: "private" },
        message: { text: "Answer", message_id: 43, reply_to_message: { message_id: 42 } },
        me: { id: 42, username: "fixture_bot" },
        api: { copyMessage: deps.sent, setMessageReaction: async () => {} },
        reply,
      },
      () => {
        throw new Error("direct manager reply fell through");
      },
    );
    return reply;
  }
  return { tap, preview, quick, direct };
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

describe("answering indicator after bot preview delivery", () => {
  async function opened(kind: string) {
    const bot = setup();
    if (kind === "direct reply") return bot.direct;
    const button =
      kind === "AI" ? await bot.preview("Answer") : (await bot.quick("Answer", "Guest")).callback;
    return () => bot.tap(button);
  }

  it.each(["AI", "quick reply", "direct reply"])(
    "%s leaves a replacement indicator after delayed delivery",
    async (kind) => {
      const deliver = await opened(kind);
      markAnswering(client, 90, "old");
      let sent!: () => void;
      let release!: (receipt: { message_id: number }) => void;
      const admitted = new Promise<void>((resolve) => {
        sent = resolve;
      });
      const telegram = new Promise<{ message_id: number }>((resolve) => {
        release = resolve;
      });
      deps.sent.mockImplementationOnce(() => {
        sent();
        return telegram;
      });
      const pending = deliver();
      await Promise.race([
        admitted,
        pending.then(() => {
          throw new Error("No delivery admitted");
        }),
      ]);
      markAnswering(client, 90, "new");
      release({ message_id: 8 });
      await pending;
      try {
        expect(answeringNow(client)).toEqual({ managerId: 90, name: "new" });
        expect(deps.store).toHaveBeenCalledWith(expect.objectContaining({ delivered: true }));
      } finally {
        clearAnswering(client);
      }
    },
  );

  it.each(["AI", "quick reply", "direct reply"])(
    "%s preserves the indicator when delivery is refused",
    async (kind) => {
      const deliver = await opened(kind);
      markAnswering(client, 90, "draft still open");
      deps.sent.mockRejectedValueOnce(new Error("synthetic refusal"));
      try {
        await deliver();
        expect(answeringNow(client)).toEqual({ managerId: 90, name: "draft still open" });
        expect(deps.store).toHaveBeenCalledWith(expect.objectContaining({ delivered: false }));
      } finally {
        clearAnswering(client);
      }
    },
  );

  it.each(["AI", "quick reply", "direct reply"])(
    "%s clears the same indicator after accepted delivery",
    async (kind) => {
      const deliver = await opened(kind);
      markAnswering(client, 90, "original");
      try {
        await deliver();
        expect(answeringNow(client)).toBeNull();
        expect(deps.store).toHaveBeenCalledWith(expect.objectContaining({ delivered: true }));
      } finally {
        clearAnswering(client);
      }
    },
  );
});

describe("manager reply diagnostics", () => {
  it.each(["AI", "quick reply", "direct reply"])(
    "%s does not write opaque provider text to logs",
    async (kind) => {
      const bot = setup();
      const deliver =
        kind === "direct reply"
          ? bot.direct
          : async () =>
              bot.tap(
                kind === "AI"
                  ? await bot.preview("Synthetic reply")
                  : (await bot.quick("Synthetic reply", "Fixture")).callback,
              );
      const privateMarker = "fixture-private-provider-detail";
      const refused = Object.assign(new Error(privateMarker), {
        error_code: 429,
        description: "Too Many Requests: " + privateMarker,
      });
      deps.sent.mockRejectedValueOnce(refused);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        await deliver();
        expect(deps.sent).toHaveBeenCalledTimes(1);
        expect(deps.store).toHaveBeenCalledWith(expect.objectContaining({ delivered: false }));
        expect(warn.mock.calls.flat().join(" ")).not.toContain(privateMarker);
        expect(warn.mock.calls.flat()).toContain("temporary");
      } finally {
        warn.mockRestore();
      }
    },
  );
});

describe("guest controls after an operator intervention", () => {
  const source = (data: string, text = "Нет, дата не подходит", label = "💬 Уточнить детали") => ({
    message_id: 42,
    date: 123,
    from: { id: 42 },
    chat: { type: "private", id: 123 },
    text,
    reply_markup: { inline_keyboard: [[{ callback_data: data, text: label }]] },
  });
  it("rejects a legacy acceptance even from the actual guest; no agreement is stored", async () => {
    const { tap } = setup();
    const { answer, reply } = await tap("cc:ok:" + client, 123, 123);
    expect(answer.mock.calls[0][0]).toMatchObject({
      show_alert: true,
      text: expect.stringContaining("устарела"),
    });
    expect(reply).not.toHaveBeenCalled();
    expect(deps.store).not.toHaveBeenCalled();
    expect(deps.sent).not.toHaveBeenCalled();
  });
  it("neutral detail choice asks the guest to type a question, never stores consent", async () => {
    const { tap } = setup();
    const data = "cc:details:" + client;
    const { reply } = await tap(data, 123, 123, source(data));
    expect(reply.mock.calls[0][0]).toContain("уточнить");
    expect(deps.store).not.toHaveBeenCalled();
    expect(deps.sent).not.toHaveBeenCalled();
  });
  it("reports the actual button and refusal text without inventing any agreement", async () => {
    const { tap } = setup();
    deps.admins.mockReturnValue([90]);
    const data = "cc:ok:" + client;
    await tap(data, 123, 123, source(data, "Нет, <дата> не подходит", "✅ Подходит"));
    await tap(data, 123, 123, source(data, "Нет, <дата> не подходит", "✅ Подходит"));
    expect(deps.sent).toHaveBeenCalledTimes(1);
    expect(deps.sent).toHaveBeenCalledWith(90, expect.stringContaining("✅ Подходит"), {
      parse_mode: "HTML",
    });
    const text = (deps.sent.mock.calls[0] as unknown[])[1];
    expect(text).toContain("Нет, &lt;дата&gt; не подходит");
    expect(text).toContain("сообщением #42");
    expect(text).toContain("Ничего не подтверждено");
    expect(deps.store).not.toHaveBeenCalled();
  });
  it("does not report a forged or inaccessible button or repeat an uncertain edit", async () => {
    const { tap } = setup();
    deps.admins.mockReturnValue([90]);
    const data = "cc:details:" + client;
    await tap(data, 123, 123, source("cc:ask:" + client));
    await tap(data, 123, 123, { ...source(data), date: 0 });
    await tap(data, 123, 123, source(data), async () => {
      throw Error("already removed");
    });
    expect(deps.sent).not.toHaveBeenCalled();
    expect(deps.store).not.toHaveBeenCalled();
  });
  it("shows the operator the buttons actually attached to a delivered reply", async () => {
    const bot = setup();
    deps.keyboard.mockReturnValue({
      inline_keyboard: [
        [{ text: "💬 Уточнить детали", callback_data: "cc:details:" + client }],
        [{ text: "❓ Есть вопрос", callback_data: "cc:ask:" + client }],
      ],
    });
    const reply = await bot.direct();
    expect(reply).toHaveBeenCalledWith(
      "Кнопки под сообщением: 💬 Уточнить детали · ❓ Есть вопрос",
      { reply_parameters: { message_id: 43 } },
    );
    expect(deps.store).toHaveBeenCalledWith(expect.objectContaining({ delivered: true }));
  });
});
