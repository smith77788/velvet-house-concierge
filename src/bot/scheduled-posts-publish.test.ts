import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Api, GrammyError } from "grammy";

const m = vi.hoisted(() => ({
  claim: vi.fn(),
  failed: vi.fn(),
  published: vi.fn(),
  retry: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/server/db", () => ({
  dbAvailable: () => true,
  getSettings: async () => ({ info_channel: "@current" }),
}));
vi.mock("@/server/channel", () => ({
  channelChatId: (v: string) => v || null,
  channelPostUrl: () => null,
}));
vi.mock("@/server/scheduled-posts", () => ({
  claimDuePost: m.claim,
  markFailed: m.failed,
  markPublished: m.published,
  retryLater: m.retry,
}));
vi.mock("./status", () => ({ recordBotError: m.error }));
import { publishDueScheduledPosts } from "./scheduled-posts-run";

describe("scheduled publisher cadence decisions", () => {
  const sendPhoto = vi.fn();
  const sendMessage = vi.fn();
  const api = { sendPhoto, sendMessage } as unknown as Api;
  const post = {
    id: 10,
    adminId: 9000,
    channel: "@current",
    photoFileId: "photo",
    caption: "post",
    buttons: [],
    label: "ИИ · Пост",
    status: "sent",
  };
  beforeEach(() => {
    vi.resetAllMocks();
    m.claim.mockResolvedValue(null);
    m.failed.mockResolvedValue(undefined);
    m.published.mockResolvedValue(undefined);
    m.retry.mockResolvedValue(true);
    sendPhoto.mockResolvedValue({ message_id: 55 });
    sendMessage.mockResolvedValue({ message_id: 56 });
  });

  it("does not send skipped backlog to the channel, reports why and publishes a fresh slot", async () => {
    m.claim
      .mockResolvedValueOnce({ ...post, status: "canceled", skipReason: "late" })
      .mockResolvedValueOnce({ ...post, id: 11, status: "canceled", skipReason: "spacing" })
      .mockResolvedValueOnce({ ...post, id: 12 });
    expect(await publishDueScheduledPosts(api)).toBe(1);
    expect(sendPhoto).toHaveBeenCalledTimes(1);
    expect(sendPhoto.mock.calls[0][0]).toBe("@current");
    expect(sendMessage.mock.calls[0][1]).toContain("больше часа назад");
    expect(sendMessage.mock.calls[1][1]).toContain("меньше 2 часов");
    expect(m.claim).toHaveBeenCalledWith("@current");
    expect(m.published).toHaveBeenCalledWith(12);
  });

  it("does not resend a successful publication if bookkeeping or the owner notification fails", async () => {
    m.claim.mockResolvedValueOnce(post);
    m.published.mockRejectedValue(new Error("database lost"));
    sendMessage.mockRejectedValue(new Error("owner blocked bot"));
    expect(await publishDueScheduledPosts(api)).toBe(1);
    expect(sendPhoto).toHaveBeenCalledTimes(1);
    expect(m.retry).not.toHaveBeenCalled();
    expect(m.failed).not.toHaveBeenCalled();
  });

  it("still retries an explicitly rejected send after a Telegram flood limit", async () => {
    m.claim.mockResolvedValueOnce(post);
    sendPhoto.mockRejectedValue(
      new GrammyError(
        "flood",
        {
          ok: false,
          error_code: 429,
          description: "too many",
          parameters: { retry_after: 90 },
        },
        "sendPhoto",
        {},
      ),
    );
    expect(await publishDueScheduledPosts(api)).toBe(0);
    expect(m.retry).toHaveBeenCalledWith(10, 95);
    expect(m.published).not.toHaveBeenCalled();
  });
});
