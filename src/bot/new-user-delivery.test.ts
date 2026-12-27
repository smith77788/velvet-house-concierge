import { Bot, GrammyError, HttpError } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IN_APP_ALERT, registerNewUserActions } from "./new-user";

const { send, client } = vi.hoisted(() => ({ send: vi.fn(), client: vi.fn() }));
vi.mock("@/server/db", async (original) => ({
  ...(await original<typeof import("@/server/db")>()),
  dbAvailable: () => true,
  sql: () => async () => [],
}));
vi.mock("@/server/dialogs", async (original) => ({
  ...(await original<typeof import("@/server/dialogs")>()),
  clientBrief: client,
}));
vi.mock("@/server/guest-message", () => ({ sendToGuest: send }));
vi.mock("./guest-lang", () => ({ storedGuestLang: async () => "ru" }));

const manager = { id: 123, is_bot: false as const, first_name: "Test manager" };
const clientId = "00000000-0000-4000-8000-000000000001";
const telegramFailure = (error_code: number, description: string) =>
  new GrammyError("fixture", { ok: false, error_code, description }, "sendMessage", {});

async function tap(action: "hi" | "help", canAct = true, app = "https://catalogue.invalid") {
  const bot = new Bot("888:fixture", {
    botInfo: { id: 888, username: "test_bot", is_bot: true, first_name: "Test Bot" } as never,
  });
  const calls: { method: string; text?: string }[] = [];
  bot.api.config.use(async (_previous, method, payload) => {
    calls.push({ method, text: (payload as { text?: string }).text });
    return { ok: true, result: true } as never;
  });
  registerNewUserActions(bot, { canAct: () => canAct, webAppUrl: app });
  await bot.handleUpdate({
    update_id: 1,
    callback_query: {
      id: "fixture",
      from: manager,
      chat_instance: "fixture",
      data: `nu:${action}:${clientId}`,
      message: {
        message_id: 4,
        date: 0,
        chat: { ...manager, type: "private" },
        text: "Новый гость",
      },
    },
  } as never);
  return calls;
}

describe("new user operator delivery receipts", () => {
  beforeEach(() => {
    send.mockReset();
    client.mockReset().mockResolvedValue({ tg_user_id: 456 });
  });

  it.each(["hi", "help"] as const)("does not replay %s after a lost reply", async (action) => {
    send.mockRejectedValueOnce(
      new HttpError("fixture transport", new Error("fixture private detail")),
    );
    const calls = await tap(action);
    expect(send).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([
      {
        method: "answerCallbackQuery",
        text: "Доставка не подтверждена. Проверьте историю перед повторной отправкой.",
      },
    ]);
  });

  it.each([
    [403, "Forbidden: bot was blocked by the user", "Подтверждена блокировка этого бота.", true],
    [403, "Forbidden: user is deactivated", "Аккаунт клиента деактивирован.", false],
    [403, "Forbidden: privacy settings", "Блокировка не подтверждена.", false],
    [429, "Too Many Requests", "Доставка не подтверждена.", false],
    [502, "Bad Gateway", "Доставка не подтверждена.", false],
    [400, "Bad Request: message is too long", "Блокировка не подтверждена.", false],
  ] as const)("does not replay or mislabel Telegram %s %s", async (code, why, text, blocked) => {
    send.mockRejectedValueOnce(telegramFailure(code, why));
    const calls = await tap("hi");
    expect(send).toHaveBeenCalledTimes(1);
    expect(calls.find((x) => x.method === "answerCallbackQuery")?.text).toContain(text);
    const edit = calls.find((x) => x.method === "editMessageText");
    if (blocked) expect(edit?.text).toContain("Клиент заблокировал бота");
    else expect(edit).toBeUndefined();
  });

  it.each(["hi", "help"] as const)(
    "saves %s in the app when the bot has no private chat",
    async (action) => {
      send.mockRejectedValueOnce(telegramFailure(400, "Bad Request: chat not found"));
      const calls = await tap(action);
      expect(send).toHaveBeenCalledTimes(1);
      expect(calls.find((x) => x.method === "answerCallbackQuery")?.text).toBe(IN_APP_ALERT);
      expect(calls.find((x) => x.method === "editMessageText")?.text).toContain("в приложении");
    },
  );

  it("falls back once without the button after its definitive rejection", async () => {
    send.mockRejectedValueOnce(telegramFailure(400, "Bad Request: BUTTON_TYPE_INVALID"));
    const calls = await tap("hi");
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][3]?.reply_markup).toBeDefined();
    expect(send.mock.calls[1]).toHaveLength(3);
    expect(calls.find((x) => x.method === "answerCallbackQuery")?.text).toBe(
      "Приветствие отправлено.",
    );
  });

  it("does not send without operator permission", async () => {
    expect(await tap("hi", false)).toEqual([
      { method: "answerCallbackQuery", text: "Недостаточно прав." },
    ]);
    expect(send).not.toHaveBeenCalled();
  });
});
