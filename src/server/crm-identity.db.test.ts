import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("Telegram CRM identity on Postgres", () => {
  let db: typeof import("./db");
  let crm: typeof import("./crm");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "crm_identity");
    db = await import("./db");
    await db.ensureSchema();
    crm = await import("./crm");
  });

  it("keeps users without usernames in separate client cards", async () => {
    const first = await crm.upsertTelegramClient({ id: 701, first_name: "Алексей" }, "бот");
    const second = await crm.upsertTelegramClient({ id: 702, first_name: "Борис" }, "бот");
    const firstAgain = await crm.upsertTelegramClient({ id: 701, first_name: "Алексей" }, "бот");

    expect(firstAgain).toBe(first);
    expect(second).not.toBe(first);

    const rows = await db.sql()<{ id: string; tg_user_id: number; tg_username: string | null }[]>`
      SELECT id, tg_user_id::int AS tg_user_id, tg_username
      FROM clients
      WHERE tg_user_id IN (701, 702)
      ORDER BY tg_user_id`;
    expect(rows).toEqual([
      { id: first, tg_user_id: 701, tg_username: null },
      { id: second, tg_user_id: 702, tg_username: null },
    ]);
  });
});
