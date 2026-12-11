import type { Api } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  attempted: [] as number[],
  failures: new Map<number, unknown>(),
  audit: vi.fn(),
}));

vi.mock("@/server/bot-reachability", () => ({
  otherActiveBots: async () => [2, 3],
  logReplyDelivery: mocks.audit,
  sendManagerReply: async (bot: number, _guest: number, _route: string, _client: string,
    send: () => Promise<unknown>) => {
    mocks.attempted.push(bot);
    if (mocks.failures.has(bot)) throw mocks.failures.get(bot);
    return await send();
  },
}));
vi.mock("./bot-apis", () => ({
  botApiFor: (id: number) => ({ api: {} as Api, username: () => "fixture" + id }),
}));

import { deliverToGuest } from "./guest-delivery";

const blocked = { error_code: 403, description: "Forbidden: bot was blocked by the user" };
const missing = { error_code: 400, description: "Bad Request: chat not found" };
const deliver = () =>
  deliverToGuest({ id: 1, api: {} as Api }, 42, "operator-fixture", "request-fixture",
    (_api, own) => async () => own ? "own" : "alternate");

describe("manager reply alternate acknowledgement", () => {
  beforeEach(() => {
    mocks.attempted.length = 0;
    mocks.failures.clear();
    mocks.audit.mockClear();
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

  it("returns successful primary replies without a fallback", async () => {
    await expect(deliver()).resolves.toMatchObject({ botId: 1, sent: "own" });
    expect(mocks.attempted).toEqual([1]);
  });
});
