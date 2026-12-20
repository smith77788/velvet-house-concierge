import { Bot } from "grammy";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const { barrier } = vi.hoisted(() => ({
  barrier: { enabled: false, reads: 0, release: undefined as (() => void) | undefined },
}));
vi.mock("@/server/dialogs", async (original) => {
  const module = await original<typeof import("@/server/dialogs")>();
  return {
    ...module,
    clientBrief: async (id: string) => {
      const snapshot = await module.clientBrief(id);
      if (barrier.enabled && !snapshot?.manager_id) {
        barrier.reads++;
        if (barrier.reads === 1) await new Promise<void>((resolve) => (barrier.release = resolve));
        else barrier.release?.();
      }
      return snapshot;
    },
  };
});

const base = process.env.TEST_DATABASE_URL;
describe.skipIf(!base)("claim a new client in the operator bot", () => {
  let sql: typeof import("@/server/db").sql;
  let register: typeof import("./new-user").registerNewUserActions;
  beforeAll(async () => {
    const url = new URL(base!);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw Error("local DB only");
    process.env.DATABASE_URL = await freshDatabase(base!, "new_user_claim");
    ({ sql } = await import("@/server/db"));
    await (await import("@/server/crm")).ensureCrmSchema();
    ({ registerNewUserActions: register } = await import("./new-user"));
  });

  afterAll(async () => {
    if (sql) await sql().end();
  });

  const client = async () => {
    const [row] = await sql()<{ id: string }[]>`
      INSERT INTO clients(display_name) VALUES('synthetic guest') RETURNING id`;
    return row.id;
  };

  async function tap(clientId: string, id: number, allowed = true, first_name = "Fixture manager") {
    const bot = new Bot("888:fixture", {
      botInfo: { id: 888, username: "test_bot", is_bot: true, first_name: "Fixture" } as never,
    });
    const calls: Array<{ method: string; text?: string }> = [];
    bot.api.config.use(async (_previous, method, payload) => {
      calls.push({ method, text: (payload as { text?: string }).text });
      return { ok: true, result: true } as never;
    });
    register(bot, { canAct: () => allowed, webAppUrl: "" });
    const from = { id, first_name, is_bot: false };
    await bot.handleUpdate({
      update_id: id,
      callback_query: {
        id: String(id),
        from,
        chat_instance: "fixture",
        data: `nu:take:${clientId}`,
        message: {
          message_id: 4,
          date: 0,
          chat: { ...from, type: "private" },
          text: "Новый гость",
        },
      },
    } as never);
    expect(calls.every((x) => ["answerCallbackQuery", "editMessageText"].includes(x.method))).toBe(
      true,
    );
    return calls;
  }

  const current = async (id: string) => {
    const [row] = await sql()<{ manager_id: string | null; events: number }[]>`
      SELECT manager_id, (SELECT count(*)::int FROM client_events WHERE client_id=${id}) AS events
      FROM clients WHERE id=${id}`;
    return [row.manager_id === null ? null : Number(row.manager_id), row.events];
  };

  it("confirms one winner, preserves the loser and denial, and never duplicates a receipt", async () => {
    const id = await client();
    barrier.enabled = true;
    let out;
    try {
      out = await Promise.all([tap(id, 123), tap(id, 124)]);
    } finally {
      barrier.enabled = false;
      barrier.release?.();
    }
    const won = out.map((calls) => calls[0].text === "Клиент закреплён за вами.");
    expect(won.filter(Boolean)).toHaveLength(1);
    const owner = won[0] ? 123 : 124;
    expect(out[won[0] ? 1 : 0]).toEqual([
      { method: "answerCallbackQuery", text: "Этого клиента уже ведёт другой менеджер." },
    ]);
    expect(await current(id)).toEqual([owner, 1]);
    expect((await tap(id, owner))[0].text).toContain("за вами");
    expect((await tap(id, 125, false))[0].text).toBe("Недостаточно прав.");
    expect(await current(id)).toEqual([owner, 1]);
  });

  it("rolls back assignment if its CRM audit insert is rejected", async () => {
    const id = await client();
    await sql()`ALTER TABLE client_events ADD CONSTRAINT fixture_reject_claim
      CHECK (actor <> 'Fixture private db detail')`;
    const logs = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await tap(id, 456, true, "Fixture private db detail")).toEqual([
        {
          method: "answerCallbackQuery",
          text: "Не удалось подтвердить назначение. Обновите карточку.",
        },
      ]);
      expect(await current(id)).toEqual([null, 0]);
      expect(JSON.stringify(logs.mock.calls)).not.toContain("Fixture private db detail");
    } finally {
      logs.mockRestore();
      await sql()`ALTER TABLE client_events DROP CONSTRAINT fixture_reject_claim`;
    }
    expect((await tap(id, 456))[0].text).toBe("Клиент закреплён за вами.");
    expect(await current(id)).toEqual([456, 1]);
  });
});
