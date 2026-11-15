/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import { Bot, BotError } from "grammy";
import { runChatsConcurrently, updateKey } from "./concurrency";

const botInfo = { id: 1, is_bot: true, first_name: "b", username: "b" } as any;
let nextId = 1;
const msg = (chatId: number, text: string) =>
  ({
    update_id: nextId++,
    message: {
      message_id: nextId,
      date: 0,
      chat: { id: chatId, type: "private" },
      from: { id: chatId, is_bot: false, first_name: "g" },
      text,
    },
  }) as any;

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  return { open, opened };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("updateKey", () => {
  it("groups a chat's messages, taps and payments together", () => {
    expect(updateKey(msg(7, "hi"))).toBe("c:7");
    expect(
      updateKey({
        update_id: 1,
        callback_query: { from: { id: 7 }, message: { chat: { id: 7 } } },
      } as any),
    ).toBe("c:7");
    expect(updateKey({ update_id: 2, pre_checkout_query: { from: { id: 7 } } } as any)).toBe("c:7");
    expect(updateKey({ update_id: 3, inline_query: { from: { id: 9 } } } as any)).toBe("c:9");
    expect(updateKey({ update_id: 4 } as any)).toBe("u:4");
  });
});

describe("runChatsConcurrently", () => {
  it("a slow chat no longer blocks another chat, and each chat keeps its order", async () => {
    const bot = new Bot("1:test", { botInfo });
    const slow = gate();
    const log: string[] = [];
    bot.on("message:text", async (ctx) => {
      if (ctx.message.text === "slow") await slow.opened;
      log.push(`${ctx.chat.id}:${ctx.message.text}`);
    });
    const s = runChatsConcurrently(bot, () => {});
    await (bot as any).handleUpdates([msg(1, "slow"), msg(1, "after"), msg(2, "fast")]);
    await tick();
    expect(log).toEqual(["2:fast"]);
    expect(s.pending()).toBe(2);
    slow.open();
    expect(await s.drain(1000)).toBe(true);
    expect(log).toEqual(["2:fast", "1:slow", "1:after"]);
    expect((bot as any).lastTriedUpdateId).toBeGreaterThan(0);
  });

  it("a failing update reaches the error handler and the chat goes on", async () => {
    const bot = new Bot("1:test", { botInfo });
    const seen: string[] = [];
    bot.on("message:text", (ctx) => {
      if (ctx.message.text === "boom") throw new Error("boom");
      seen.push(ctx.message.text);
    });
    const errors: unknown[] = [];
    const s = runChatsConcurrently(bot, (e) => void errors.push(e));
    await (bot as any).handleUpdates([msg(3, "boom"), msg(3, "ok")]);
    await s.drain(1000);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(BotError);
    expect(seen).toEqual(["ok"]);
  });

  it("caps the work in progress: the batch waits for a free slot", async () => {
    const bot = new Bot("1:test", { botInfo });
    const g = gate();
    bot.on("message:text", () => g.opened);
    const s = runChatsConcurrently(bot, () => {}, 2);
    let accepted = false;
    const batch = (bot as any)
      .handleUpdates([msg(10, "a"), msg(11, "b"), msg(12, "c")])
      .then(() => (accepted = true));
    await tick();
    expect(accepted).toBe(false);
    expect(s.pending()).toBe(2);
    g.open();
    await batch;
    expect(accepted).toBe(true);
    expect(await s.drain(1000)).toBe(true);
  });

  it("drain gives up after its time limit", async () => {
    const bot = new Bot("1:test", { botInfo });
    bot.on("message:text", () => new Promise(() => {}));
    const s = runChatsConcurrently(bot, () => {});
    await (bot as any).handleUpdates([msg(20, "hang")]);
    expect(await s.drain(10)).toBe(false);
  });
});
