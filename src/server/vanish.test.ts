import { describe, expect, it } from "vitest";
import { deleteBatches, isVanishTimer, noteBotSend, sentMessageIds, vanishTimerOf } from "./vanish";

describe("vanishing chat: pure parts", () => {
  it("accepts only the offered timers", () => {
    expect([60, 360, 1440].every(isVanishTimer)).toBe(true);
    expect(isVanishTimer(0)).toBe(false);
    expect(isVanishTimer(2880)).toBe(false);
  });

  it("reads message ids from one message, an album and copied ids", () => {
    expect(sentMessageIds({ message_id: 7, chat: {} })).toEqual([7]);
    expect(sentMessageIds([{ message_id: 3 }, { message_id: 4 }])).toEqual([3, 4]);
    expect(sentMessageIds(true)).toEqual([]);
    expect(sentMessageIds(null)).toEqual([]);
  });

  it("groups by chat, drops repeats and cuts batches of 100", () => {
    const rows = [
      ...Array.from({ length: 150 }, (_, i) => ({ chat_id: "5", message_id: i + 1 })),
      { chat_id: 5, message_id: 1 },
      { chat_id: 9, message_id: 2 },
    ];
    const b = deleteBatches(rows);
    expect(b.map((x) => [x.chatId, x.ids.length])).toEqual([
      [5, 100],
      [5, 50],
      [9, 1],
    ]);
  });

  it("does nothing for guests without the timer", () => {
    expect(vanishTimerOf(42)).toBe(0);
    expect(() => noteBotSend("sendMessage", 42, { message_id: 1 })).not.toThrow();
    expect(() => noteBotSend("getMe", -100, {})).not.toThrow();
  });
});
