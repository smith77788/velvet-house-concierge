import type { Api } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  attempted: [] as number[],
  otherActiveBots: vi.fn(async () => [2, 3]),
  failures: new Map<number, unknown>(),
  audit: vi.fn(),
  pendingRefusal: vi.fn<() => { error: unknown } | undefined>(),
}));

vi.mock("@/server/bot-reachability", () => ({
  otherActiveBots: mocks.otherActiveBots,
  logReplyDelivery: mocks.audit,
  pendingProviderRefusal: mocks.pendingRefusal,
  sendManagerReply: async (
    bot: number,
    _guest: number,
    _route: string,
    _client: string,
    send: () => Promise<unknown>,
  ) => {
    mocks.attempted.push(bot);
    if (mocks.failures.has(bot)) throw mocks.failures.get(bot);
    return await send();
  },
}));
vi.mock("./bot-apis", () => ({
  botApiFor: (id: number) => ({ api: {} as Api, username: () => "fixture" + id }),
}));

import { deliverToGuest, withGuestDeliveryBudget } from "./guest-delivery";

const blocked = { error_code: 403, description: "Forbidden: bot was blocked by the user" };
const missing = { error_code: 400, description: "Bad Request: chat not found" };
const deliver = (admission?: AbortSignal) =>
  deliverToGuest(
    { id: 1, api: {} as Api },
    42,
    "operator-fixture",
    "request-fixture",
    (_api, own) => async () => (own ? "own" : "alternate"),
    admission,
  );

describe("manager reply alternate acknowledgement", () => {
  beforeEach(() => {
    mocks.attempted.length = 0;
    mocks.otherActiveBots.mockReset().mockResolvedValue([2, 3]);
    mocks.failures.clear();
    mocks.audit.mockClear();
    mocks.pendingRefusal.mockReset();
  });

  it.each([
    new Error("synthetic acknowledgement timeout"),
    { error_code: 503, description: "upstream temporarily unavailable" },
    { error_code: 400, description: "unclassified failure" },
  ])("stops at an unconfirmed alternate result: %s", async (failure) => {
    mocks.failures.set(1, blocked);
    mocks.failures.set(2, failure);
    await expect(deliver()).rejects.toBe(failure);
    expect(mocks.attempted).toEqual([1, 2]);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("continues after definite missing chat and reports a confirmed alternative", async () => {
    mocks.failures.set(1, blocked);
    mocks.failures.set(2, missing);
    await expect(deliver()).resolves.toMatchObject({ botId: 3, sent: "alternate" });
    expect(mocks.attempted).toEqual([1, 2, 3]);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  });

  it("does not try another route after an uncertain primary result", async () => {
    const uncertain = new Error("synthetic acknowledgement timeout");
    mocks.failures.set(1, uncertain);
    await expect(deliver()).rejects.toBe(uncertain);
    expect(mocks.attempted).toEqual([1]);
  });

  it("preserves the primary refusal after all definitive alternatives fail", async () => {
    mocks.failures.set(1, blocked);
    mocks.failures.set(2, missing);
    mocks.failures.set(3, blocked);
    await expect(deliver()).rejects.toBe(blocked);
    expect(mocks.attempted).toEqual([1, 2, 3]);
  });

  it("does not attempt a different route after the deadline expires during lookup", async () => {
    vi.useFakeTimers();
    let finishLookup!: (ids: number[]) => void;
    try {
      mocks.failures.set(1, blocked);
      mocks.otherActiveBots.mockImplementationOnce(
        () =>
          new Promise<number[]>((resolve) => {
            finishLookup = resolve;
          }),
      );
      const result = withGuestDeliveryBudget(deliver, 4000, "reply");
      const expired = expect(result).rejects.toThrow("timed out");
      await vi.advanceTimersByTimeAsync(4000);
      await expired;
      expect(mocks.attempted).toEqual([1]);
      finishLookup([2, 3]);
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.attempted).toEqual([1]);
      expect(mocks.audit).not.toHaveBeenCalled();
    } finally {
      finishLookup?.([]);
      vi.useRealTimers();
    }
  });

  it("preserves a known refusal without opening fallback after the deadline", async () => {
    vi.useFakeTimers();
    let finish!: (error: unknown) => void;
    try {
      const result = withGuestDeliveryBudget(
        (admission) => deliverToGuest(
          { id: 1, api: {} as Api }, 42, "operator-fixture", "request-fixture",
          () => () => new Promise<never>((_, reject) => { finish = reject; }),
          admission,
        ),
        4000,
        "reply",
      );
      mocks.pendingRefusal.mockReturnValue({ error: blocked });
      const refusal = expect(result).rejects.toBe(blocked);
      await vi.advanceTimersByTimeAsync(4000);
      await refusal;
      finish(blocked);
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.attempted).toEqual([1]);
      expect(mocks.otherActiveBots).not.toHaveBeenCalled();
    } finally {
      finish?.(blocked);
      vi.useRealTimers();
    }
  });

  it("returns successful primary replies without a fallback", async () => {
    await expect(deliver()).resolves.toMatchObject({ botId: 1, sent: "own" });
    expect(mocks.attempted).toEqual([1]);
  });
});
