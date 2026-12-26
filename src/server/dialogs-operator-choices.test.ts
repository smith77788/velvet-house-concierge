import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { query, keyboard, language } = vi.hoisted(() => ({
  query: vi.fn((input: unknown) => {
    if (!Array.isArray(input)) return input;
    if (input.join(" ").includes("FROM clients c WHERE c.id"))
      return Promise.resolve([{ id: "client-1", tg_user_id: 123 }]);
    return Promise.resolve([{ id: "message-1" }]);
  }),
  keyboard: vi.fn(),
  language: vi.fn(async () => "en"),
}));
vi.mock("./db", () => ({ dbAvailable: () => true, sql: () => query }));
vi.mock("./crm", () => ({
  ensureCrmSchema: vi.fn(),
  addEvent: vi.fn(),
  upsertTelegramClient: vi.fn(),
}));
vi.mock("./quiet", () => ({ quietBody: (_method: string, body: unknown) => body }));
vi.mock("./vanish", () => ({ noteBotSend: vi.fn() }));
vi.mock("@/bot/client-choices", () => ({ replyKeyboardFor: keyboard }));
vi.mock("@/bot/guest-lang", () => ({ storedGuestLang: language }));
const { sendToClient } = await import("./dialogs");

const markup = { inline_keyboard: [[{ text: "Question", callback_data: "cc:ask:client-1" }]] };
const text = "Synthetic operator reply";
let transport: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("BOT_TOKEN", "synthetic-token");
  keyboard.mockResolvedValue(markup);
  transport = vi.fn(async () => ({ ok: true, json: async () => ({ result: { message_id: 99 } }) }));
  vi.stubGlobal("fetch", transport);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function body() {
  expect(transport).toHaveBeenCalledTimes(1);
  return JSON.parse(transport.mock.calls[0][1].body);
}

describe("operator reply controls through the real sendToClient entry", () => {
  it("includes only the shared policy's returned keyboard for explicit operator reply", async () => {
    expect(await sendToClient("client-1", text, "operator", { operatorChoices: true })).toEqual({
      ok: true,
    });
    expect(language).toHaveBeenCalledWith(123);
    expect(keyboard).toHaveBeenCalledWith("client-1", "en", undefined, text);
    expect(body()).toEqual({ chat_id: 123, text, reply_markup: markup });
  });
  it("keeps default callers unchanged, without calculating choices", async () => {
    expect(await sendToClient("client-1", text, "бот")).toEqual({ ok: true });
    expect(keyboard).not.toHaveBeenCalled();
    expect(language).not.toHaveBeenCalled();
    expect(body()).toEqual({ chat_id: 123, text });
  });
  it("does not fabricate a keyboard if the shared policy returns nothing", async () => {
    keyboard.mockResolvedValue(undefined);
    expect(await sendToClient("client-1", text, "operator", { operatorChoices: true })).toEqual({
      ok: true,
    });
    expect(body()).toEqual({ chat_id: 123, text });
  });
});
