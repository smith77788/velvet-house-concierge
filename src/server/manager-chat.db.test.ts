import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const BASE = process.env.TEST_DATABASE_URL;
describe.skipIf(!BASE)("manager unread receipts (Postgres)", () => {
  let db: typeof import("./db");
  let chat: typeof import("./manager-chat");
  let a: string;
  let b: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "manager_chat");
    db = await import("./db");
    const crm = await import("./crm");
    await crm.ensureCrmSchema();
    a = await crm.upsertTelegramClient({ id: 1001, first_name: "A" }, "test");
    b = await crm.upsertTelegramClient({ id: 1002, first_name: "B" }, "test");
    chat = await import("./manager-chat");
  });
  afterAll(async () => {
    if (db) await db.sql().end();
  });

  const message = async (clientId: string, direction: "in" | "out") => {
    const [row] = await db.sql()<{ id: string }[]>`
      INSERT INTO client_messages (client_id, direction, text)
      VALUES (${clientId}, ${direction}, 'hello') RETURNING id::text`;
    return row.id;
  };

  it("keeps new arrivals and other clients unread, with independent manager receipts", async () => {
    const own = await message(a, "in");
    const old = await message(a, "out");
    const other = await message(b, "out");
    expect((await chat.managerChatSummary(a)).unread).toBe(1);
    const page = await chat.managerChatMessages(a);
    expect((await chat.managerChatSummary(a)).unread).toBe(1);
    const arriving = await message(a, "out");
    await chat.markManagerChatRead(a, [...page.messages.map((m) => m.id), other]);
    expect((await chat.managerChatSummary(a)).unread).toBe(1);
    expect((await chat.managerChatSummary(b)).unread).toBe(1);
    const rows = await db.sql()<
      { id: string; read_at: string | null; client_read_at: string | null }[]
    >`
      SELECT id::text, read_at, client_read_at FROM client_messages WHERE client_id = ${a}`;
    expect(rows.find((m) => m.id === old)?.client_read_at).not.toBeNull();
    expect(rows.find((m) => m.id === own)?.client_read_at).toBeNull();
    expect(rows.find((m) => m.id === arriving)?.client_read_at).toBeNull();
    expect(rows.every((m) => m.read_at === null)).toBe(true);
    await chat.markManagerChatRead(a, [old]);
    expect((await chat.managerChatSummary(a)).unread).toBe(1);
  });

  it("paginates beyond the former six-message preview without gaps", async () => {
    for (let i = 0; i < 55; i++) await message(b, "out");
    const newest = await chat.managerChatMessages(b);
    const older = await chat.managerChatMessages(b, newest.messages[0].id);
    expect(newest.messages).toHaveLength(50);
    expect(newest.hasMore).toBe(true);
    expect(older.messages).toHaveLength(6);
    expect(older.hasMore).toBe(false);
    expect(new Set([...newest.messages, ...older.messages].map((m) => m.id)).size).toBe(56);
  });
});
