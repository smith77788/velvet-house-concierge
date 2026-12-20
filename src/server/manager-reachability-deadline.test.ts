import { beforeEach, describe, expect, it, vi } from "vitest";
import { withTimeout } from "@/bot/relay-queue";
import { withGuestDeliveryBudget } from "@/bot/guest-delivery";

const mock = vi.hoisted(() => ({
  sql: Object.assign(vi.fn(), { begin: vi.fn() }),
}));

vi.mock("./db", () => ({ dbAvailable: () => true, sql: () => mock.sql }));
vi.mock("./crm", () => ({ ensureCrmSchema: async () => {} }));

import { botBlockedAt, sendManagerReply } from "./bot-reachability";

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

  it("does not log database exception text when optional block lookup fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mock.sql.mockImplementation((strings: TemplateStringsArray) => {
        if (strings.join("").includes("SELECT blocked_at"))
          return Promise.reject(new Error("synthetic sensitive diagnostic and endpoint"));
        return Promise.resolve([]);
      });
      await expect(botBlockedAt(42, 123)).resolves.toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith("[reachability] block lookup skipped");
    } finally {
      warn.mockRestore();
    }
  });

  it("does not start a send if the reachability read finishes after the manager deadline", async () => {
    vi.useFakeTimers();
    const readStarted = deferred<void>();
    const reachability = deferred<[]>();
    try {
      mock.sql.mockImplementationOnce(() => {
        readStarted.resolve(undefined);
        return reachability.promise;
      });
      const send = vi.fn(async () => ({ message_id: 51 }));
      const reply = withGuestDeliveryBudget(
        (admission) => sendManagerReply(123, 42, "test", "client", send, admission),
        4000,
        "reply",
      );
      const expired = expect(reply).rejects.toMatchObject({ deliveryFailure: "temporary" });
      await readStarted.promise;
      await vi.advanceTimersByTimeAsync(4000);
      await expired;
      reachability.resolve([]);
      await vi.advanceTimersByTimeAsync(0);
      expect(send).not.toHaveBeenCalled();
      expect(mock.sql.begin).not.toHaveBeenCalled();
    } finally {
      reachability.resolve([]);
      vi.useRealTimers();
    }
  });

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

  it.each(["persisted", "rejected"])(
    "returns a proved Telegram refusal before optional storage is %s",
    async (outcome) => {
      vi.useFakeTimers();
      const started = deferred<void>();
      const write = deferred<boolean>();
      const refused = { error_code: 403, description: "Forbidden: bot was blocked by the user" };
      try {
        mock.sql.begin.mockImplementation(() => {
          started.resolve(undefined);
          return write.promise;
        });
        const send = vi.fn(async () => { throw refused; });
        const reply = withGuestDeliveryBudget(
          (admission) => sendManagerReply(123, 42, "test", "client", send, admission),
          4000,
          "reply",
        );
        const observed = reply.catch((error: unknown) => error);
        await started.promise;
        await vi.advanceTimersByTimeAsync(4000);
        expect(await observed).toBe(refused);
        expect(send).toHaveBeenCalledTimes(1);
        expect(mock.sql.begin).toHaveBeenCalledTimes(1);
      } finally {
        if (outcome === "persisted") write.resolve(true);
        else write.reject(new Error("fixture: optional store unavailable"));
        await vi.advanceTimersByTimeAsync(0);
        vi.useRealTimers();
      }
    },
  );
});
