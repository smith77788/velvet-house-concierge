import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("privacy history erasure isolation", () => {
  let db: typeof import("./db");
  let privacy: typeof import("./privacy");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "privacy");
    db = await import("./db");
    privacy = await import("./privacy");
    await privacy.ensurePrivacySchema();
    const s = db.sql();
    await s.unsafe(
      "DROP TABLE IF EXISTS model_chat_relay, model_chat_active, model_chat_messages, model_chats, client_messages, clients CASCADE",
    );
    await s.unsafe(`
      CREATE TABLE model_chats (id UUID PRIMARY KEY, client_tg_id BIGINT NOT NULL, status TEXT NOT NULL DEFAULT 'open');
      CREATE TABLE model_chat_messages (id BIGSERIAL PRIMARY KEY, chat_id UUID NOT NULL REFERENCES model_chats(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE model_chat_active (tg_user_id BIGINT PRIMARY KEY, chat_id UUID NOT NULL REFERENCES model_chats(id));
      CREATE TABLE model_chat_relay (tg_chat_id BIGINT NOT NULL, tg_message_id BIGINT NOT NULL, chat_id UUID NOT NULL REFERENCES model_chats(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (tg_chat_id, tg_message_id));
      CREATE TABLE clients (id UUID PRIMARY KEY, tg_user_id BIGINT NOT NULL);
      CREATE TABLE client_messages (id BIGSERIAL PRIMARY KEY, client_id UUID NOT NULL REFERENCES clients(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
    `);
    await s.unsafe(`
      INSERT INTO model_chats (id, client_tg_id) VALUES
        ('00000000-0000-0000-0000-000000000001', 100),
        ('00000000-0000-0000-0000-000000000002', 200);
      INSERT INTO model_chat_messages (chat_id) VALUES
        ('00000000-0000-0000-0000-000000000001'),
        ('00000000-0000-0000-0000-000000000002');
      INSERT INTO model_chat_active (tg_user_id, chat_id) VALUES
        (100, '00000000-0000-0000-0000-000000000001'),
        (1000, '00000000-0000-0000-0000-000000000002');
      INSERT INTO model_chat_relay (tg_chat_id, tg_message_id, chat_id) VALUES
        (1, 1, '00000000-0000-0000-0000-000000000001'),
        (2, 2, '00000000-0000-0000-0000-000000000002');
      INSERT INTO clients (id, tg_user_id) VALUES
        ('10000000-0000-0000-0000-000000000001', 100),
        ('20000000-0000-0000-0000-000000000002', 200);
      INSERT INTO client_messages (client_id) VALUES
        ('10000000-0000-0000-0000-000000000001'),
        ('20000000-0000-0000-0000-000000000002');
    `);
  });

  it("expires old relay pointers together with a positive chat TTL", async () => {
    await db.sql()`UPDATE model_chat_relay SET created_at = now() - interval '2 days' WHERE tg_chat_id = 2`;
    await privacy.setChatTtl(200, 1);
    const remaining = await db.sql()<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM model_chat_relay WHERE tg_chat_id = 2`;
    expect(remaining[0]?.n).toBe(0);
  });

  it("erases only owned rows, invalidates owned pointers, and is retry-safe", async () => {
    // The TTL test above expired user 200's old pointer; give them a fresh one.
    await db.sql()`
      INSERT INTO model_chat_relay (tg_chat_id, tg_message_id, chat_id)
      VALUES (2, 3, '00000000-0000-0000-0000-000000000002')`;
    const first = await privacy.eraseMyChatHistory(100);
    expect(first).toMatchObject({
      modelChatMessages: 1,
      conciergeMessages: 1,
      total: 2,
      invalidated: { activeChatPointers: 1, relayPointers: 1, closedChats: 1 },
      wasNoop: false,
    });

    const receipt = await db.sql()<
      {
        n: number;
        model_chat_messages: number;
        concierge_messages: number;
        no_op: boolean;
      }[]
    >`
      SELECT COUNT(*)::int AS n, MAX(model_chat_messages)::int AS model_chat_messages,
        MAX(concierge_messages)::int AS concierge_messages, BOOL_AND(no_op) AS no_op
      FROM privacy_erase_receipts WHERE receipt_id = ${first.operation.receiptId}::uuid`;
    expect(receipt[0]).toMatchObject({
      n: 1,
      model_chat_messages: 1,
      concierge_messages: 1,
      no_op: false,
    });

    const other = await db.sql()<{ n: number }[]>`
      SELECT ((SELECT COUNT(*) FROM model_chat_messages) + (SELECT COUNT(*) FROM client_messages))::int AS n`;
    expect(other[0]?.n).toBe(2);
    const otherPointers = await db.sql()<{ active: number; relay: number }[]>`
      SELECT
        (SELECT COUNT(*) FROM model_chat_active WHERE tg_user_id = 1000)::int AS active,
        (SELECT COUNT(*) FROM model_chat_relay WHERE tg_chat_id = 2)::int AS relay`;
    expect(otherPointers[0]).toEqual({ active: 1, relay: 1 });

    const retry = await privacy.eraseMyChatHistory(100);
    expect(retry.wasNoop).toBe(true);
    expect(retry.total).toBe(0);
    expect(retry.invalidated).toEqual({ activeChatPointers: 0, relayPointers: 0, closedChats: 0 });
    const receipts = await db.sql()<{ no_op: boolean }[]>`
      SELECT no_op FROM privacy_erase_receipts
      WHERE tg_user_id = 100 ORDER BY completed_at ASC`;
    expect(receipts).toHaveLength(2);
    expect(receipts.map((row) => row.no_op)).toEqual([false, true]);
  });
});
