/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";
import { GrammyError } from "grammy";
import {
  deliveryStatus,
  isBlockedDescription,
  isBotBlockedError,
  isUnreachableError,
} from "./delivery-status";

const blockedRes = {
  ok: false,
  error_code: 403,
  description: "Forbidden: bot was blocked by the user",
};
const okRes = { ok: true, result: { message_id: 1 } };
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(known: number[] = []) {
  const onBlocked = vi.fn(async () => true);
  const onActive = vi.fn(async () => true);
  const t = deliveryStatus({ onBlocked, onActive, loadBlocked: async () => known });
  const call = (res: any, method = "sendMessage", chat_id: unknown = 42) =>
    t((async () => res) as any, method as any, { chat_id } as any);
  return { onBlocked, onActive, call };
}

describe("deliveryStatus", () => {
  it("persists confirmed blocks before returning each API result", async () => {
    const { onBlocked, onActive, call } = setup();
    await call(blockedRes);
    await call(blockedRes);
    expect(onBlocked).toHaveBeenCalledTimes(2);
    expect(onBlocked).toHaveBeenCalledWith(42, expect.any(Date));
    expect(onActive).not.toHaveBeenCalled();
  });

  it("clears the mark when a message gets through again", async () => {
    const { onActive, call } = setup([42]);
    await flush();
    await call(okRes);
    await call(okRes);
    expect(onActive).toHaveBeenCalledTimes(2);
  });

  it("ignores groups, channels and non-delivery methods", async () => {
    const { onBlocked, onActive, call } = setup([42]);
    await flush();
    await call(blockedRes, "sendMessage", -100123);
    await call(okRes, "getChat", 42);
    expect(onBlocked).not.toHaveBeenCalled();
    expect(onActive).not.toHaveBeenCalled();
  });

  it("does not treat other errors as a block", async () => {
    const { onBlocked, call } = setup();
    await call({ ok: false, error_code: 400, description: "Bad Request: message is too long" });
    await call({ ok: false, error_code: 429, description: "Too Many Requests" });
    await call({ ok: false, error_code: 400, description: "Bad Request: chat not found" });
    await call({ ok: false, error_code: 503, description: "Unavailable" });
    await call(blockedRes, "getChat", 42);
    expect(onBlocked).not.toHaveBeenCalled();
  });

  it("returns Telegram's answer unchanged", async () => {
    const { call } = setup();
    expect(await call(blockedRes)).toBe(blockedRes);
  });
});

describe("error classification", () => {
  const err = (code: number, description: string) =>
    new GrammyError("x", { ok: false, error_code: code, description } as any, "sendMessage", {});
  it("recognises a blocked bot and a deleted account", () => {
    expect(isBlockedDescription(403, "Forbidden: user is deactivated")).toBe(true);
    expect(isBotBlockedError(err(403, "Forbidden: bot was blocked by the user"))).toBe(true);
    expect(isBotBlockedError(err(400, "Bad Request: chat not found"))).toBe(false);
    expect(isUnreachableError(err(400, "Bad Request: chat not found"))).toBe(true);
    expect(isUnreachableError(err(429, "Too Many Requests"))).toBe(false);
    expect(isUnreachableError(new Error("network"))).toBe(false);
  });
});
