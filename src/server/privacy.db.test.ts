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
      CREATE TABLE model_chats (id UUID PRIMARY KEY, client_tg_id BIGINT NOT NULL);
      CREATE TABLE model_chat_messages (id BIGSERIAL PRIMARY KEY, chat_id UUID NOT NULL REFERENCES model_chats(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE model_chat_active (tg_user_id BIGINT PRIMARY KEY, chat_id UUID NOT NULL REFERENCES model_chats(id));
      CREATE TABLE model_chat_relay (tg_chat_id BIGINT NOT NULL, tg_message_id BIGINT NOT NULL, chat_id UUID NOT NULL REFERENCES model_chats(id), PRIMARY KEY (tg_chat_id, tg_message_id));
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

  it("erases only owned rows, invalidates owned pointers, and is retry-safe", async () => {
    const first = await privacy.eraseMyChatHistory(100);
    expect(first).toMatchObject({
      modelChatMessages: 1,
      conciergeMessages: 1,
      total: 2,
      invalidated: { activeChatPointers: 1, relayPointers: 1 },
      wasNoop: false,
    });

    const other = await db.sql()<{ n: number }[]>`
      SELECT (SELECT COUNT(*) FROM model_chat_messages) + (SELECT COUNT(*) FROM client_messages) AS n`;
    expect(other[0]?.n).toBe(2);

    const retry = await privacy.eraseMyChatHistory(100);
    expect(retry.wasNoop).toBe(true);
    expect(retry.total).toBe(0);
    expect(retry.invalidated).toEqual({ activeChatPointers: 0, relayPointers: 0 });
  });
});
