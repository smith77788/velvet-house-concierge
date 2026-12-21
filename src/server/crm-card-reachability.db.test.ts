import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("web CRM card: evidence for the configured bot", () => {
  let db: typeof import("./db");
  let crm: typeof import("./crm");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "crm_card_reach");
    vi.stubEnv("BOT_TOKEN", "123:fixture");
    db = await import("./db");
    crm = await import("./crm");
    const reach = await import("./bot-reachability");
    await reach.ensureBotReachability();
  });

  afterAll(async () => {
    await db.sql().end();
    await db.lockSql().end();
    vi.unstubAllEnvs();
  });

  it.each([
    [7001, 123, "blocked", "blocked"],
    [7002, 124, "blocked", "unknown"],
    [7003, 123, "active", "active"],
    [7004, 123, "deactivated", "deactivated"],
    [7005, 123, "chat_not_found", "chat_not_found"],
    [7006, null, null, "unknown"],
    [7007, 123, "active", "agency_banned"],
    [null, null, null, "no_link"],
  ] as const)(
    "for client %s and bot %s keeps evidence distinct",
    async (user, bot, observed, expected) => {
      const s = db.sql();
      // The unscoped legacy mark is intentionally stale in all rows.
      const [{ id }] = await s<{ id: string }[]>`INSERT INTO clients
      (tg_user_id, display_name, status, bot_started_at, bot_blocked_at)
      VALUES (${user}, 'Synthetic', ${expected === "agency_banned" ? "blocked" : "new"}, now(), now())
      RETURNING id::text`;
      if (user !== null && bot !== null && observed !== null)
        await s`INSERT INTO bot_chat_reachability (bot_id, tg_user_id, state, observed_at, source)
        VALUES (${bot}, ${user}, ${observed}, now(), 'fixture')`;

      const webCard = await crm.getClientCard(id, { primaryBotStatus: true });
      expect(webCard?.botReachability).toBe(expected);
      expect((await crm.getClientCard(id))?.botReachability).toBeUndefined();
      expect(
        await s`SELECT 1 FROM clients WHERE id = ${id} AND bot_blocked_at IS NOT NULL`,
      ).toHaveLength(1);
    },
  );

  it("returns unknown when there is no configured primary bot", async () => {
    vi.stubEnv("BOT_TOKEN", "");
    try {
      const id = await crm.upsertTelegramClient({ id: 7999 }, "fixture");
      expect((await crm.getClientCard(id, { primaryBotStatus: true }))?.botReachability).toBe(
        "unknown",
      );
    } finally {
      vi.stubEnv("BOT_TOKEN", "123:fixture");
    }
  });
});
