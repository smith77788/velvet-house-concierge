import { describe, expect, it, vi } from "vitest";

vi.mock("@/bot", () => ({ stopBot: async () => {} }));
vi.mock("@/bot/relay", () => ({ closeRelayQueues: async () => {} }));
vi.mock("@/server/crm-automation", () => ({ stopCrmAutomation: async () => {} }));
vi.mock("./db", () => ({ closeDb: async () => {} }));
vi.mock("./send-retry", () => ({ flushPendingRetries: async () => 0 }));

const { within } = await import("./shutdown");

describe("shutdown steps", () => {
  it("moves on when a step hangs", async () => {
    vi.useFakeTimers();
    try {
      let done = false;
      const step = within(new Promise(() => {}), 3_000, "hanging").then(() => (done = true));
      await vi.advanceTimersByTimeAsync(2_999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await step;
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never throws when a step fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(within(Promise.reject(new Error("boom")), 1_000, "failing")).resolves.toBe(
      undefined,
    );
  });
});
