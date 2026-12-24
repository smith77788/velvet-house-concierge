import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const URL = process.env.TEST_DATABASE_URL;
const refused = { error_code: 403, description: "Forbidden: bot was blocked by the user" };

describe.skipIf(!URL)("manager reply reachability receipts", () => {
  let db: typeof import("./db");
  let reach: typeof import("./bot-reachability");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(URL!, "manager_reach_receipt");
    process.env.BOT_TOKEN = "123:fake";
    db = await import("./db");
    reach = await import("./bot-reachability");
    await reach.ensureBotReachability();
  });

  afterAll(async () => {
    await db.sql().end();
    await db.lockSql().end();
  });

  async function client(user: number) {
    const [row] = await db.sql()<{ id: string }[]>`
      INSERT INTO clients (tg_user_id, display_name) VALUES (${user}, 'Synthetic') RETURNING id`;
    return row.id;
  }

  async function afterTick(start: number) {
    // Ensure a deterministic ordering of observations, not simultaneous fake ticks.
    while (Date.now() <= start) await new Promise((resolve) => setTimeout(resolve, 1));
  }

  it.each(["blocked", "active"] as const)(
    "does not overwrite a newer same-bot observation with a late transformer %s receipt",
    async (outcome) => {
      const { deliveryStatus } = await import("@/bot/delivery-status");
      const user = outcome === "blocked" ? 3110 : 3111;
      const clientId = await client(user);
      const handler = deliveryStatus({
        onBlocked: (id, startedAt?: Date) =>
          reach.observeBotReachability(123, id, "blocked", "telegram-api", new Date(), startedAt),
        onActive: (id, startedAt?: Date) =>
          reach.observeBotReachability(123, id, "active", "telegram-api", new Date(), startedAt),
      });
      const newer = outcome === "blocked" ? "active" : "blocked";
      const receipt =
        outcome === "blocked"
          ? { ok: false as const, ...refused }
          : { ok: true as const, result: { message_id: 41 } };
      const provider = async () => {
        await afterTick(Date.now());
        await reach.observeBotReachability(123, user, newer, "telegram-update");
        return receipt;
      };
      // The synthetic transport implements only sendMessage, not all grammY methods.
      await expect(
        handler(provider as Parameters<typeof handler>[0], "sendMessage", {
          chat_id: user,
          text: "synthetic",
        }),
      ).resolves.toBe(receipt);
      const [row] = await db.sql()`SELECT state, source FROM bot_chat_reachability
        WHERE bot_id = 123 AND tg_user_id = ${user}`;
      expect(row).toMatchObject({ state: newer, source: "telegram-update" });
      const [clientRow] = await db.sql()`SELECT bot_blocked_at FROM clients WHERE id = ${clientId}`;
      expect(clientRow.bot_blocked_at !== null).toBe(newer === "blocked");
    },
  );

  it("does not cache a delayed block over a newer message from the same bot", async () => {
    const user = 3100;
    const clientId = await client(user);
    const late = vi.fn(async () => {
      await afterTick(Date.now());
      await reach.observeBotReachability(123, user, "active", "telegram-update");
      throw refused;
    });
    await expect(reach.sendManagerReply(123, user, "test", clientId, late)).rejects.toBe(refused);
    const next = vi.fn(async () => ({ message_id: 1 }));
    await expect(reach.sendManagerReply(123, user, "test", clientId, next)).resolves.toEqual({
      message_id: 1,
    });
    expect(next).toHaveBeenCalledTimes(1);
    const [row] = await db.sql()`SELECT bot_blocked_at FROM clients WHERE id = ${clientId}`;
    expect(row.bot_blocked_at).toBeNull();
  });

  it("preserves newer confirmed block evidence after a delayed delivery receipt", async () => {
    const user = 3101;
    const clientId = await client(user);
    const late = vi.fn(async () => {
      await afterTick(Date.now());
      await reach.observeBotReachability(123, user, "blocked", "telegram-update");
      return { message_id: 2 };
    });
    await expect(reach.sendManagerReply(123, user, "test", clientId, late)).resolves.toEqual({
      message_id: 2,
    });
    expect(await reach.botBlockedAt(user, 123)).not.toBeNull();
  });

  it("does not resolve a same-tick conflict in favor of a late receipt", async () => {
    const user = 3103;
    const clientId = await client(user);
    const tick = new Date();
    vi.setSystemTime(tick);
    try {
      const late = vi.fn(async () => {
        await reach.observeBotReachability(123, user, "active", "telegram-update", tick);
        throw refused;
      });
      await expect(reach.sendManagerReply(123, user, "test", clientId, late)).rejects.toBe(refused);
      expect(await reach.botBlockedAt(user, 123)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("records refusal on the correct bot even if a different bot received a newer message", async () => {
    const user = 3104;
    const clientId = await client(user);
    const late = vi.fn(async () => {
      await afterTick(Date.now());
      await reach.observeBotReachability(456, user, "active", "telegram-update");
      throw refused;
    });
    await expect(reach.sendManagerReply(123, user, "test", clientId, late)).rejects.toBe(refused);
    expect(await reach.botBlockedAt(user, 123)).not.toBeNull();
    expect(await reach.botBlockedAt(user, 456)).toBeNull();
  });

  it("does not send after a real lock delays preflight past the operator deadline", async () => {
    const { withGuestDeliveryBudget } = await import("@/bot/guest-delivery");
    const user = 3105;
    const clientId = await client(user);
    const provider = vi.fn(async () => ({ message_id: 3 }));
    let release!: () => void;
    let acquired!: () => void;
    const locked = new Promise<void>((resolve) => {
      acquired = resolve;
    });
    const unlock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holder = db.sql().begin(async (tx) => {
      await tx`LOCK TABLE bot_chat_reachability IN ACCESS EXCLUSIVE MODE`;
      acquired();
      await unlock;
    });
    await Promise.race([locked, holder]);
    let finish!: () => void;
    const settled = new Promise<void>((resolve) => {
      finish = resolve;
    });
    try {
      const operator = withGuestDeliveryBudget(
        (admission) =>
          reach.sendManagerReply(123, user, "test", clientId, provider, admission).finally(finish),
        300,
        "test reply",
      );
      await expect(operator).rejects.toMatchObject({ deliveryFailure: "temporary" });
      expect(provider).not.toHaveBeenCalled();
    } finally {
      release();
      await holder;
      await settled;
    }
    expect(provider).not.toHaveBeenCalled();
  });

  it("keeps the provider refusal when a real receipt lock reaches the deadline", async () => {
    const { withGuestDeliveryBudget } = await import("@/bot/guest-delivery");
    const user = 3106;
    const clientId = await client(user);
    const provider = vi.fn(async () => {
      throw refused;
    });
    let release!: () => void;
    let acquired!: () => void;
    const locked = new Promise<void>((resolve) => {
      acquired = resolve;
    });
    const unlock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holder = db.sql().begin(async (tx) => {
      // SHARE permits the reachability SELECT, not the receipt's INSERT/UPDATE.
      await tx`LOCK TABLE bot_chat_reachability IN SHARE MODE`;
      acquired();
      await unlock;
    });
    await Promise.race([locked, holder]);
    try {
      const reply = withGuestDeliveryBudget(
        (admission) => reach.sendManagerReply(123, user, "test", clientId, provider, admission),
        500,
        "test reply",
      );
      await expect(reply).rejects.toBe(refused);
      expect(provider).toHaveBeenCalledTimes(1);
      expect(await reach.botBlockedAt(user, 123)).toBeNull();
    } finally {
      release();
      await holder;
    }
    await vi.waitFor(async () => expect(await reach.botBlockedAt(user, 123)).not.toBeNull());
    expect(await reach.botBlockedAt(user, 456)).toBeNull();
  });

  it("still records a confirmed refusal if there is no newer evidence", async () => {
    const user = 3102;
    const clientId = await client(user);
    const send = vi.fn(async () => {
      throw refused;
    });
    await expect(reach.sendManagerReply(123, user, "test", clientId, send)).rejects.toBe(refused);
    expect(await reach.botBlockedAt(user, 123)).not.toBeNull();
  });
});
