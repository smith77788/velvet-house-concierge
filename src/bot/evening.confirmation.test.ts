import { Bot } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { EMPTY_ASK } from "@/lib/evening-parse";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  changeStatus: vi.fn(async () => null),
  hasPerm: vi.fn(() => true),
}));
vi.mock("@/server/evening", async (original) => ({
  ...(await original<typeof import("@/server/evening")>()),
  confirmEvening: mocks.confirm,
}));
vi.mock("@/server/inquiry", async (original) => ({
  ...(await original<typeof import("@/server/inquiry")>()),
  changeLeadStatus: mocks.changeStatus,
}));
vi.mock("@/server/telegram-auth", async (original) => ({
  ...(await original<typeof import("@/server/telegram-auth")>()),
  hasPerm: mocks.hasPerm,
}));

const { registerEvening } = await import("./evening");
const requestId = "11111111-1111-1111-1111-111111111111";

async function tap({
  rejected = [] as number[],
  modelId = 22 as number | null,
  permitted = true,
  admin = true,
  stale = false,
  topic = 77 as number | null,
} = {}) {
  vi.clearAllMocks();
  mocks.hasPerm.mockReturnValue(permitted);
  mocks.confirm.mockResolvedValue(
    stale
      ? null
      : {
          view: {
            leadId: "synthetic-lead",
            locale: "ru",
            tgUserId: 11,
            topicId: topic,
            ask: EMPTY_ASK,
          },
          name: "Fixture",
          modelTgId: modelId,
        },
  );
  const bot = new Bot("1:fixture", {
    botInfo: {
      id: 1,
      is_bot: true,
      first_name: "Fixture",
      username: "fixture_bot",
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      supports_join_request_queries: false,
      can_connect_to_business: false,
      has_main_web_app: false,
      has_topics_enabled: false,
      allows_users_to_create_topics: false,
      can_manage_bots: false,
    },
  });
  const calls: { method: string; data: Record<string, unknown> }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    const data = payload as Record<string, unknown>;
    calls.push({ method, data });
    if (method === "sendMessage" && rejected.includes(Number(data.chat_id))) {
      return { ok: false, error_code: 403, description: "synthetic private error" };
    }
    // The intercepted methods are typed individually by grammY; no fallback transport.
    return {
      ok: true,
      result: method === "sendMessage" || method === "editMessageText" ? { message_id: 100 } : true,
    } as never;
  });
  registerEvening(bot, { isAdmin: () => admin });
  await bot.handleUpdate({
    update_id: 1,
    callback_query: {
      id: "fixture",
      from: { id: 2, is_bot: false, first_name: "Operator", username: "operator" },
      data: "ev:ok:" + requestId,
      chat_instance: "fixture",
      message: {
        message_id: 99,
        date: 1,
        chat: { id: 2, type: "private", first_name: "Operator" },
        text: "Карточка <синтетика>",
      },
    },
  });
  return calls;
}

describe("manager evening notification receipts", () => {
  it.each([
    [[], 22, "Telegram принял", "Telegram принял"],
    [[11], 22, "не подтверждено", "Telegram принял"],
    [[22], 22, "Telegram принял", "не подтверждено"],
    [[], null, "Telegram принял", "не отправляли"],
  ] as const)(
    "reports each acknowledgement without inferring client block (%j, %j)",
    async (rejected, modelId, guest, model) => {
      const calls = await tap({ rejected: [...rejected], modelId });
      const edits = calls.filter((x) => x.method === "editMessageText");
      expect(edits).toHaveLength(1);
      expect(edits[0].data.text).toContain("✅ Подтвердил @operator");
      expect(edits[0].data.text).toContain("Карточка &lt;синтетика&gt;");
      expect(edits[0].data.text).toContain(`гость — ${guest}; модель — ${model}.`);
      expect(edits[0].data.text).not.toContain("synthetic private error");
      const sends = calls.filter((x) => x.method === "sendMessage").map((x) => x.data);
      expect(sends.map((x) => x.chat_id)).toEqual(modelId ? [11, 22] : [11]);
      expect(sends[0].message_thread_id).toBe(77);
      expect(mocks.changeStatus).toHaveBeenCalledTimes(1);
    },
  );

  it.each([{ permitted: false }, { admin: false }, { stale: true }])(
    "does not send or edit on denied or already-processed callbacks (%j)",
    async (flags) => {
      const calls = await tap(flags);
      expect(calls.map((x) => x.method)).toEqual(["answerCallbackQuery"]);
      expect(mocks.changeStatus).not.toHaveBeenCalled();
    },
  );
});
