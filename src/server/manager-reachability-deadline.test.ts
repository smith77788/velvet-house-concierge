import { beforeEach, describe, expect, it, vi } from "vitest";
import { withTimeout } from "@/bot/relay-queue";

const mock = vi.hoisted(() => ({
  sql: Object.assign(vi.fn(), { begin: vi.fn() }),
}));

vi.mock("./db", () => ({ dbAvailable: () => true, sql: () => mock.sql }));
vi.mock("./crm", () => ({ ensureCrmSchema: async () => {} }));

import { sendManagerReply } from "./bot-reachability";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("manager reply provider acknowledgement", () => {
  beforeEach(() => {
    mock.sql.mockReset().mockResolvedValue([]);
    mock.sql.begin.mockReset();
  });

  it.each(["saved", "failed"])(
    "returns the Telegram message id before optional reachability is %s",
    async (outcome) => {
      vi.useFakeTimers();
      const started = deferred<void>();
      const write = deferred<boolean>();
      try {
        mock.sql.begin.mockImplementation(() => {
          started.resolve(undefined);
          return write.promise;
        });
        const send = vi.fn(async () => ({ message_id: 51 }));
        const reply = withTimeout(sendManagerReply(123, 42, "test", "client", send), 4000, "reply");
        const settled = reply.then(
          (value) => ({ value }),
          (error: Error) => ({ error: error.message }),
        );
        await started.promise;
        await vi.advanceTimersByTimeAsync(4000);
        expect(await settled).toEqual({ value: { message_id: 51 } });
        expect(send).toHaveBeenCalledTimes(1);
        expect(mock.sql.begin).toHaveBeenCalledTimes(1);
      } finally {
        if (outcome === "saved") write.resolve(true);
        else write.reject(new Error("fixture: optional store unavailable"));
        await vi.advanceTimersByTimeAsync(0);
        vi.useRealTimers();
      }
    },
  );

  it("does not claim delivery or start a reachability write without a provider receipt", async () => {
    vi.useFakeTimers();
    const started = deferred<void>();
    const provider = deferred<{ message_id: number }>();
    try {
      const send = vi.fn(() => {
        started.resolve(undefined);
        return provider.promise;
      });
      const reply = withTimeout(sendManagerReply(123, 42, "test", "client", send), 4000, "reply");
      const timedOut = expect(reply).rejects.toThrow("reply");
      await started.promise;
      await vi.advanceTimersByTimeAsync(4000);
      await timedOut;
      expect(send).toHaveBeenCalledTimes(1);
      expect(mock.sql.begin).not.toHaveBeenCalled();
    } finally {
      provider.reject(new Error("fixture: no provider acknowledgement"));
      await vi.advanceTimersByTimeAsync(0);
      vi.useRealTimers();
    }
  });
});
