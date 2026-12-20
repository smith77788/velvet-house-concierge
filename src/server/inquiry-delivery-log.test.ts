import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  archived: vi.fn(),
  blockedAt: vi.fn(),
  adminIdsWith: vi.fn(),
  retryInBackground: vi.fn(),
  observe: vi.fn(),
  observeActive: vi.fn(),
}));

vi.mock("./dialogs", () => ({ logBotMessage: mocks.archived }));
vi.mock("./telegram-auth", async (load) => ({
  ...(await load<typeof import("./telegram-auth")>()),
  adminIdsWith: mocks.adminIdsWith,
}));
vi.mock("./send-retry", async (load) => ({
  ...(await load<typeof import("./send-retry")>()),
  retryInBackground: mocks.retryInBackground,
}));
vi.mock("./bot-reachability", async (load) => ({
  ...(await load<typeof import("./bot-reachability")>()),
  botBlockedAt: mocks.blockedAt,
  observeDeliveryFailure: mocks.observe,
  observeBotReachability: mocks.observeActive,
}));

import { notifyAdminsQueued, notifyClient } from "./inquiry";
import { SendError } from "./send-retry";

describe("direct inquiry notification logs", () => {
  const guest = 78123456;
  const admin = 78234567;
  const secretText = "SYNTHETIC_PRIVATE_MESSAGE";
  const providerText = "Bad Request: chat not found PRIVATE_FIXTURE_EXTRA";
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BOT_TOKEN", "1:synthetic");
    mocks.adminIdsWith.mockReturnValue([admin]);
    mocks.archived.mockResolvedValue(undefined);
    mocks.blockedAt.mockResolvedValue(null);
    mocks.observe.mockResolvedValue(undefined);
    mocks.observeActive.mockResolvedValue(undefined);
    mocks.retryInBackground.mockImplementation(
      (_send, error) => error instanceof SendError && (error.status ?? 0) >= 500,
    );
    fetchMock.mockImplementation(async () =>
      Response.json({ description: providerText }, { status: 400 }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("records the failed guest archive without logging the recipient or payload", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await notifyClient(guest, secretText)).toBe(false);
    expect(mocks.archived).toHaveBeenCalledExactlyOnceWith(guest, secretText, false);
    expect(mocks.retryInBackground).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "[inquiry] guest notification skipped:",
      "chat_not_found",
    );
  });

  it("keeps a preconfirmed block local and records the failed archive", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.blockedAt.mockResolvedValueOnce(new Date(0));
    expect(await notifyClient(guest, secretText)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.retryInBackground).not.toHaveBeenCalled();
    expect(mocks.archived).toHaveBeenCalledExactlyOnceWith(guest, secretText, false);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "[inquiry] guest notification skipped:",
      "blocked",
    );
  });

  it("does not trust category or message fields from a transport rejection", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rejection = Object.assign(new Error(secretText), { deliveryFailure: secretText });
    fetchMock.mockRejectedValue(rejection);
    expect(await notifyClient(guest, secretText)).toBe(false);
    expect(mocks.retryInBackground.mock.calls[0][1]).toBe(rejection);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "[inquiry] guest notification skipped:",
      "temporary",
    );
  });

  it.each([
    [200, { sent: 1, queued: 0 }],
    [403, { sent: 0, queued: 0 }],
  ] as const)(
    "returns HTTP %s outcome when the optional reachability store stalls",
    async (status, expected) => {
      vi.useFakeTimers();
      let start!: () => void;
      let finish!: () => void;
      const started = new Promise<void>((resolve) => {
        start = resolve;
      });
      const write = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const store = status === 200 ? mocks.observeActive : mocks.observe;
      store.mockImplementationOnce(() => {
        start();
        return write;
      });
      fetchMock.mockImplementation(async () =>
        Response.json(
          status === 200 ? { ok: true } : { description: "Forbidden: bot was blocked by the user" },
          { status },
        ),
      );
      vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const pending = notifyAdminsQueued(secretText);
        const receipt = vi.fn();
        void pending.then(receipt);
        await started;
        await vi.advanceTimersByTimeAsync(1000);
        expect(receipt).toHaveBeenCalledExactlyOnceWith(expected);
        expect(store).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        finish();
        await vi.advanceTimersByTimeAsync(0);
        vi.useRealTimers();
      }
    },
  );

  it.each([
    [400, "chat_not_found", 0],
    [503, "temporary", 1],
  ] as const)(
    "keeps manager retry admission for an HTTP %s without logging provider fields",
    async (status, category, queued) => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      fetchMock.mockImplementation(async () =>
        Response.json({ description: providerText }, { status }),
      );
      expect(await notifyAdminsQueued(secretText)).toEqual({ sent: 0, queued });
      expect(mocks.retryInBackground).toHaveBeenCalledTimes(1);
      const failure = mocks.retryInBackground.mock.calls[0][1];
      expect(failure).toBeInstanceOf(SendError);
      expect(failure.status).toBe(status);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledExactlyOnceWith("[inquiry]", category);
    },
  );
});
