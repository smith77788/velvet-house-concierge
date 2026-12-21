/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// The owner's "backup now" against a real Postgres, Telegram faked.
const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("backup on demand (real DB)", () => {
  const OWNER = 7001;
  const calls: { method: string; payload: any }[] = [];
  const uploads: { chat: string; caption: string }[] = [];
  let reject = "";
  let bot: import("grammy").Bot;
  let sql: typeof import("@/server/db").sql;
  let upd = 1;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "backup_now");
    process.env.ADMIN_IDS = String(OWNER);
    process.env.BOT_TOKEN = "123:fake";
    process.env.BACKUP_PASSWORD = "a-long-test-password";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: FormData }) => {
        if (reject)
          return new Response(JSON.stringify({ ok: false, description: reject }), { status: 400 });
        uploads.push({
          chat: String(init.body.get("chat_id")),
          caption: String(init.body.get("caption")),
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );
    ({ sql } = await import("@/server/db"));
    const { ensureSchema } = await import("@/server/db");
    await ensureSchema();
    const { Bot } = await import("grammy");
    const { registerBackup } = await import("./backup");
    bot = new Bot("123:fake", {
      botInfo: { id: 9, is_bot: true, first_name: "b", username: "b" } as any,
    });
    bot.api.config.use(async (_prev, method, payload) => {
      calls.push({ method, payload });
      return { ok: true, result: method.startsWith("send") ? { message_id: 1 } : true } as any;
    });
    registerBackup(bot);
  });

  afterAll(async () => {
    const { closeDb } = await import("@/server/db");
    await closeDb();
    vi.unstubAllGlobals();
  });

  // The copy is made in the background; wait for it like the owner would.
  const press = async (from: number) => {
    await pressOnly(from);
    await (await import("./backup")).backupSettled();
  };
  const pressOnly = (from: number) =>
    bot.handleUpdate({
      update_id: upd++,
      callback_query: {
        id: String(upd),
        from: { id: from, is_bot: false, first_name: "O" },
        chat_instance: "x",
        data: "bk:now",
        message: { message_id: 3, date: 0, chat: { id: from, type: "private" }, text: "m" },
      },
    } as any);
  const lastText = () =>
    String(calls.filter((c) => c.method === "sendMessage").at(-1)?.payload.text ?? "");

  it("sends the encrypted copy to the owner and logs it", async () => {
    await press(OWNER);
    expect(uploads).toHaveLength(1);
    expect(uploads[0].chat).toBe(String(OWNER));
    expect(uploads[0].caption.length).toBeLessThanOrEqual(1024);
    expect(lastText()).toContain("Копия отправлена");
    const [row] = await sql()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM backup_log`;
    expect(row.n).toBe(1);
    const { backupStatusLine } = await import("./backup");
    expect(await backupStatusLine()).toContain("Последняя резервная копия");
  });

  it("waits between runs and ignores non-owners", async () => {
    await press(OWNER);
    expect(lastText()).toContain("пару минут");
    const before = calls.length;
    await press(4242);
    expect(calls.length).toBe(before + 1); // only the callback answer
  });

  it("shows Telegram's reason when the file is refused", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 5 * 60_000);
    reject = "Bad Request: chat not found";
    await press(OWNER);
    vi.useRealTimers();
    expect(lastText()).toContain("Telegram не принял файл");
    expect(lastText()).toContain("chat not found");
    const [row] = await sql()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM backup_log`;
    expect(row.n).toBe(1);
  });
  it("does not start a manual archive while the scheduled backup holds the lock", async () => {
    const { withDistributedJobLock } = await import("@/server/distributed-job-lock");
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => (enter = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const scheduled = withDistributedJobLock("job:backup", async () => {
      enter();
      await gate;
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 10 * 60_000);
    reject = "";
    const before = uploads.length;
    try {
      await Promise.race([
        entered,
        scheduled.then(() => {
          throw new Error("fixture did not hold the lock");
        }),
      ]);
      const [row] = await sql()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM backup_log`;
      await press(OWNER);
      expect(uploads).toHaveLength(before);
      expect(lastText()).toContain("другая резервная копия уже выполняется");
      const [after] = await sql()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM backup_log`;
      expect(after.n).toBe(row.n);
    } finally {
      release();
      await scheduled;
      vi.useRealTimers();
    }

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 15 * 60_000);
    try {
      await press(OWNER);
      expect(uploads).toHaveLength(before + 1);
      expect(lastText()).toContain("Копия отправлена");
    } finally {
      vi.useRealTimers();
    }
  });

  it("releases the manual slot after progress reply fails before any backup starts", async () => {
    const { backupNow, backupSettled } = await import("./backup");
    const previous = backupSettled();
    const before = uploads.length;
    let rejectProgress!: (error: Error) => void;
    const progress = new Promise<never>((_resolve, reject) => {
      rejectProgress = reject;
    });
    const reply = vi.fn(() => progress);
    const failedContext = { from: { id: OWNER }, reply } as unknown as import("grammy").Context;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 30 * 60_000);
    reject = "";
    try {
      const request = backupNow(failedContext);
      const observedRejection = expect(request).rejects.toThrow("synthetic reply failed");
      expect(reply).toHaveBeenCalledWith(
        "💾 Запрашиваю резервную копию базы…",
        undefined,
        expect.any(AbortSignal),
      );
      await pressOnly(OWNER);
      expect(lastText()).toContain("пару минут");
      expect(uploads).toHaveLength(before);
      expect(backupSettled()).toBe(previous);
      rejectProgress(new Error("synthetic reply failed"));
      await observedRejection;
      expect(backupSettled()).toBe(previous);
      expect(uploads).toHaveLength(before);
      await press(OWNER);
      expect(uploads).toHaveLength(before + 1);
      expect(lastText()).toContain("Копия отправлена");
    } finally {
      rejectProgress(new Error("synthetic cleanup"));
      vi.useRealTimers();
    }
  });

  it.each(["late success", "late rejection"] as const)(
    "abandons an unconfirmed progress reply before starting any backup: %s",
    async (outcome) => {
      const { backupNow, backupSettled } = await import("./backup");
      const previous = backupSettled();
      const before = uploads.length;
      const countReceipts = async () => {
        const [table] = await sql()<
          { present: boolean }[]
        >`SELECT to_regclass('backup_log') IS NOT NULL AS present`;
        if (!table.present) return 0;
        const [count] = await sql()<{ n: number }[]>`SELECT count(*)::int AS n FROM backup_log`;
        return count.n;
      };
      const initialReceipts = await countReceipts();
      let resolveReply!: (value: unknown) => void;
      let rejectReply!: (error: Error) => void;
      const progress = new Promise((resolve, reject) => {
        resolveReply = resolve;
        rejectReply = reject;
      });
      const reply = vi.fn((_text: string, _opts?: unknown, _signal?: AbortSignal) => progress);
      let expired: unknown;
      const attemptTime = Date.now() + (outcome === "late success" ? 120 : 240) * 60_000;
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      vi.setSystemTime(attemptTime);
      reject = "";
      const ctx = { from: { id: OWNER }, reply } as unknown as import("grammy").Context;
      const waited = backupNow(ctx).catch((error) => {
        expired = error;
      });
      try {
        expect(reply.mock.calls[0]?.[0]).toBe("💾 Запрашиваю резервную копию базы…");
        expect(backupSettled()).toBe(previous);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(expired).toEqual(
          new Error("Не получено подтверждение стартового сообщения резервной копии"),
        );
        expect(reply.mock.calls[0]?.[2]?.aborted).toBe(true);
        expect(backupSettled()).toBe(previous);
        vi.useRealTimers();
        if (outcome === "late success") resolveReply({ message_id: 1 });
        else rejectReply(new Error("synthetic late rejection"));
        await waited;
        expect(backupSettled()).toBe(previous);
        expect(uploads).toHaveLength(before);
        expect(await countReceipts()).toBe(initialReceipts);
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(attemptTime + 5_000);
        await press(OWNER);
        expect(uploads).toHaveLength(before + 1);
      } finally {
        rejectReply(new Error("synthetic cleanup"));
        await waited;
        vi.useRealTimers();
      }
    },
  );
});
