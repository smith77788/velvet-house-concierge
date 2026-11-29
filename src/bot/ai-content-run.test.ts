import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GrammyError, type Api, type Bot } from "grammy";

const m = vi.hoisted(() => ({
  ready: vi.fn(),
  claim: vi.fn(),
  failure: vi.fn(),
  generate: vi.fn(),
  picture: vi.fn(),
  schedule: vi.fn(),
  set: vi.fn(),
  admins: [77],
  channel: "@channel",
  draft: vi.fn(),
  approve: vi.fn(),
}));
vi.mock("@/server/db", () => ({
  claimSetting: m.claim,
  dbAvailable: () => true,
  getSettings: async () => ({ info_channel: m.channel }),
  setSetting: m.set,
}));
vi.mock("@/server/channel", () => ({ channelChatId: (v: string) => v }));
vi.mock("@/server/scheduled-posts", () => ({
  schedulePost: m.schedule,
  cancelScheduledPost: vi.fn(),
}));
vi.mock("@/server/telegram-auth", () => ({ adminIdsWith: () => m.admins, hasPerm: () => true }));
vi.mock("@/server/ai-staff/autopilot", async (original) => ({
  ...(await original<typeof import("@/server/ai-staff/autopilot")>()),
  preparationRetryReady: m.ready,
  recordPreparationFailure: m.failure,
  getDraft: m.draft,
  scheduleApprovedDraft: m.approve,
}));
vi.mock("@/server/ai-staff/content", () => ({
  generateAiPost: m.generate,
  nextRubric: () => "how",
  rubricById: () => ({ label: "Как работает" }),
}));
vi.mock("@/server/ai-staff/settings", () => ({
  readAiStaffSettings: async () => ({
    enabled: true,
    modes: { content: "auto" },
    postTimes: ["13:00"],
  }),
}));
vi.mock("./post-pictures", () => ({
  aiPostPicture: m.picture,
  postMarkup: () => ({ inline_keyboard: [] }),
}));
vi.mock("./status", () => ({ recordBotError: vi.fn() }));
import { prepareNextSlot, registerAiContent } from "./ai-content-run";

describe("autopilot preparation recovery", () => {
  const now = new Date("2026-11-25T09:00:00Z");
  const sendPhoto = vi.fn(),
    sendMessage = vi.fn();
  const api = {
    sendPhoto,
    sendMessage,
    getMe: async () => ({ username: "bot" }),
  } as unknown as Api;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.resetAllMocks();
    m.admins = [77];
    m.channel = "@channel";
    m.ready.mockResolvedValue(true);
    m.claim.mockResolvedValue(true);
    m.failure.mockResolvedValue(new Date("2026-11-25T09:05:00Z"));
    m.generate.mockResolvedValue({
      ok: true,
      base: "how",
      headline: "title",
      post: { caption: "text" },
    });
    m.picture.mockResolvedValue(Buffer.from("image"));
    m.schedule.mockResolvedValue(1);
    sendPhoto.mockResolvedValue({ photo: [{ file_id: "photo" }] });
    sendMessage.mockResolvedValue({ message_id: 10 });
  });
  afterEach(() => vi.useRealTimers());

  it("retries transient generation failure, then queues one recovered post", async () => {
    m.generate.mockResolvedValueOnce({ ok: false, message: "HTTP 429", retryable: true });
    expect(await prepareNextSlot(api, "https://app", now)).toBe("failed");
    expect(m.failure.mock.calls[0][1]).toBe(true);
    expect(m.schedule).not.toHaveBeenCalled();
    expect(sendMessage.mock.calls[0][1]).toContain("Повторю автоматически");
    m.ready.mockResolvedValueOnce(false);
    expect(await prepareNextSlot(api, "https://app", now)).toBe("idle");
    expect(m.generate).toHaveBeenCalledTimes(1);
    expect(await prepareNextSlot(api, "https://app", new Date("2026-11-25T09:05:00Z"))).toBe(
      "scheduled",
    );
    m.claim.mockResolvedValue(false);
    expect(await prepareNextSlot(api, "https://app", new Date("2026-11-25T09:10:00Z"))).toBe(
      "idle",
    );
    expect(m.schedule).toHaveBeenCalledTimes(1);
  });

  it("does not retry refusals, bad keys or exhausted daily limits", async () => {
    m.generate.mockResolvedValue({ ok: false, message: "Ключ не принят", retryable: false });
    m.failure.mockResolvedValue(null);
    expect(await prepareNextSlot(api, "https://app", now)).toBe("failed");
    expect(m.failure.mock.calls[0][1]).toBe(false);
    expect(sendMessage.mock.calls[0][1]).toContain("слот пропущен");
    expect(m.schedule).not.toHaveBeenCalled();
  });

  it("can recover from a failed picture before anything has been queued", async () => {
    m.picture.mockResolvedValue(null);
    expect(await prepareNextSlot(api, "https://app", now)).toBe("failed");
    expect(m.failure.mock.calls[0][1]).toBe(true);
    expect(sendPhoto).not.toHaveBeenCalled();
    expect(m.schedule).not.toHaveBeenCalled();
  });

  it("never releases a slot after an uncertain queue write", async () => {
    m.schedule.mockRejectedValue(new Error("connection lost after commit"));
    await expect(prepareNextSlot(api, "https://app", now)).rejects.toThrow("after commit");
    expect(m.failure).not.toHaveBeenCalled();
  });

  it("queues exactly one post via the next admin if the first blocked the bot", async () => {
    m.admins = [77, 88, 99];
    sendPhoto.mockRejectedValueOnce(
      new GrammyError(
        "blocked",
        {
          ok: false,
          error_code: 403,
          description: "Forbidden: bot was blocked by the user",
        },
        "sendPhoto",
        {},
      ),
    );
    expect(await prepareNextSlot(api, "https://app", now)).toBe("scheduled");
    expect(sendPhoto.mock.calls.map(([id]) => id)).toEqual([77, 88, 99]);
    expect(m.schedule).toHaveBeenCalledExactlyOnceWith(
      88,
      expect.objectContaining({ photoFileId: "photo" }),
    );
    expect(m.failure).not.toHaveBeenCalled();
  });

  it("retries when at least one admin delivery failed temporarily and queues nothing", async () => {
    m.admins = [77, 88];
    sendPhoto.mockRejectedValueOnce(
      new GrammyError(
        "blocked",
        {
          ok: false,
          error_code: 403,
          description: "Forbidden",
        },
        "sendPhoto",
        {},
      ),
    );
    sendPhoto.mockRejectedValueOnce(
      new GrammyError(
        "unavailable",
        {
          ok: false,
          error_code: 503,
          description: "Unavailable",
        },
        "sendPhoto",
        {},
      ),
    );
    expect(await prepareNextSlot(api, "https://app", now)).toBe("failed");
    expect(m.failure.mock.calls[0][1]).toBe(true);
    expect(m.schedule).not.toHaveBeenCalled();
  });

  it("does not retry a slot when every admin has permanently rejected delivery", async () => {
    m.admins = [77, 88];
    sendPhoto.mockRejectedValue(
      new GrammyError(
        "blocked",
        {
          ok: false,
          error_code: 403,
          description: "Forbidden",
        },
        "sendPhoto",
        {},
      ),
    );
    expect(await prepareNextSlot(api, "https://app", now)).toBe("failed");
    expect(m.failure.mock.calls[0][1]).toBe(false);
    expect(m.schedule).not.toHaveBeenCalled();
  });
});

describe("autopilot draft approval callbacks", () => {
  const handlers = new Map<string, (ctx: unknown) => Promise<void>>();
  registerAiContent({
    callbackQuery: (pattern: RegExp, handler: (ctx: unknown) => Promise<void>) => {
      handlers.set(pattern.source, handler);
    },
  } as unknown as Bot);
  const approve = [...handlers.entries()].find(([pattern]) => pattern.startsWith("^ap:ok:"))![1];
  const ctx = () => ({
    from: { id: 77 },
    match: ["ap:ok:1", "1"],
    answerCallbackQuery: vi.fn().mockResolvedValue(true),
    editMessageText: vi.fn().mockResolvedValue(true),
  });
  beforeEach(() => {
    vi.resetAllMocks();
    m.channel = "@channel";
    m.draft.mockResolvedValue({ id: 1, rubric: "how", status: "pending" });
  });

  it("leaves a draft untouched while no destination channel is configured", async () => {
    m.channel = "";
    const c = ctx();
    await approve(c);
    expect(m.approve).not.toHaveBeenCalled();
    expect(c.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Канал не задан." }),
    );
  });

  it("offers a safe retry after an uncertain database result without claiming success", async () => {
    m.approve.mockRejectedValueOnce(new Error("connection lost"));
    const c = ctx();
    await approve(c);
    expect(c.editMessageText).not.toHaveBeenCalled();
    expect(c.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
    m.approve.mockResolvedValueOnce(null);
    await approve(c);
    expect(c.answerCallbackQuery).toHaveBeenLastCalledWith({ text: "Черновик уже обработан." });
    expect(m.schedule).not.toHaveBeenCalled();
  });
});
