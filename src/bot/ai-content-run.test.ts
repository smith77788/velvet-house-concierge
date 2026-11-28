import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Api } from "grammy";

const m = vi.hoisted(() => ({
  ready: vi.fn(),
  claim: vi.fn(),
  failure: vi.fn(),
  generate: vi.fn(),
  picture: vi.fn(),
  schedule: vi.fn(),
  set: vi.fn(),
}));
vi.mock("@/server/db", () => ({
  claimSetting: m.claim,
  dbAvailable: () => true,
  getSettings: async () => ({ info_channel: "@channel" }),
  setSetting: m.set,
}));
vi.mock("@/server/channel", () => ({ channelChatId: (v: string) => v }));
vi.mock("@/server/scheduled-posts", () => ({
  schedulePost: m.schedule,
  cancelScheduledPost: vi.fn(),
}));
vi.mock("@/server/telegram-auth", () => ({ adminIdsWith: () => [77], hasPerm: () => true }));
vi.mock("@/server/ai-staff/autopilot", async (original) => ({
  ...(await original<typeof import("@/server/ai-staff/autopilot")>()),
  preparationRetryReady: m.ready,
  recordPreparationFailure: m.failure,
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
import { prepareNextSlot } from "./ai-content-run";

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
});
