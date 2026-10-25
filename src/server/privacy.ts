import { dbAvailable, ensureSchema, sql } from "./db";
import { withDistributedJobLock } from "./distributed-job-lock";
import { noteJob } from "./job-health";

// Guest privacy on the server side: disappearing conversations and an honest
// answer to "what do you keep about me". A guest picks how long messages live
// (off, a day, a week, a month); an hourly sweep deletes older ones from the
// chats with models and from the conversation with the concierge.

export const CHAT_TTL_CHOICES = [0, 1, 7, 30] as const;
export type ChatTtl = (typeof CHAT_TTL_CHOICES)[number];
export const DEFAULT_CHAT_TTL_DAYS: ChatTtl = 0;

export type ChatRetentionPolicy = {
  days: ChatTtl;
  label: string;
  description: string;
  deletes: readonly ["messages"] | readonly [];
};

/**
 * The retention contract shown to a user before they opt in.
 *
 * `0` is deliberately an explicit policy: messages are kept until the user
 * deletes their account or explicitly clears the history. Nothing is deleted
 * merely because this policy is read.
 */
export const CHAT_RETENTION_POLICIES: Readonly<Record<ChatTtl, ChatRetentionPolicy>> = {
  0: {
    days: 0,
    label: "Хранить до ручного удаления",
    description: "Сообщения не удаляются автоматически.",
    deletes: [],
  },
  1: {
    days: 1,
    label: "Удалять через 1 день",
    description: "Сообщения старше 1 дня удаляются во время плановой очистки.",
    deletes: ["messages"],
  },
  7: {
    days: 7,
    label: "Удалять через 7 дней",
    description: "Сообщения старше 7 дней удаляются во время плановой очистки.",
    deletes: ["messages"],
  },
  30: {
    days: 30,
    label: "Удалять через 30 дней",
    description: "Сообщения старше 30 дней удаляются во время плановой очистки.",
    deletes: ["messages"],
  },
};

export function chatRetentionPolicy(days: number): ChatRetentionPolicy {
  return isChatTtl(days)
    ? CHAT_RETENTION_POLICIES[days]
    : CHAT_RETENTION_POLICIES[DEFAULT_CHAT_TTL_DAYS];
}

export const isChatTtl = (n: number): n is ChatTtl =>
  (CHAT_TTL_CHOICES as readonly number[]).includes(n);

let _schema: Promise<void> | null = null;

export function ensurePrivacySchema(): Promise<void> {
  if (!_schema) {
    const s = sql();
    _schema = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS client_privacy (
          tg_user_id BIGINT PRIMARY KEY,
          chat_ttl_days INT NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      // Aggregate erase receipts are durable evidence of a completed privacy
      // operation. They contain no message text, contacts or document data.
      await s`
        CREATE TABLE IF NOT EXISTS privacy_erase_receipts (
          receipt_id UUID PRIMARY KEY,
          tg_user_id BIGINT NOT NULL,
          requested_at TIMESTAMPTZ NOT NULL,
          completed_at TIMESTAMPTZ NOT NULL,
          model_chat_messages INT NOT NULL DEFAULT 0,
          concierge_messages INT NOT NULL DEFAULT 0,
          active_chat_pointers INT NOT NULL DEFAULT 0,
          relay_pointers INT NOT NULL DEFAULT 0,
           closed_chats INT NOT NULL DEFAULT 0,
          no_op BOOLEAN NOT NULL DEFAULT false
        )
      `;
      await s`ALTER TABLE privacy_erase_receipts ADD COLUMN IF NOT EXISTS closed_chats INT NOT NULL DEFAULT 0`;
      await s`CREATE INDEX IF NOT EXISTS idx_privacy_erase_receipts_user ON privacy_erase_receipts(tg_user_id, completed_at DESC)`;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

export async function getChatTtl(userId: number): Promise<ChatTtl> {
  if (!dbAvailable()) return DEFAULT_CHAT_TTL_DAYS;
  await ensurePrivacySchema();
  const [r] = await sql()<{ d: number }[]>`
    SELECT chat_ttl_days AS d FROM client_privacy WHERE tg_user_id = ${userId}`;
  return r && isChatTtl(r.d) ? r.d : DEFAULT_CHAT_TTL_DAYS;
}

export async function chatTtlFor(userIds: number[]): Promise<Map<number, ChatTtl>> {
  const out = new Map<number, ChatTtl>();
  if (!userIds.length || !dbAvailable()) return out;
  await ensurePrivacySchema();
  const ids = [...new Set(userIds)];
  for (const id of ids) out.set(id, DEFAULT_CHAT_TTL_DAYS);
  const rows = await sql()<{ id: string; d: number }[]>`
    SELECT tg_user_id::text AS id, chat_ttl_days AS d FROM client_privacy
    WHERE tg_user_id IN ${sql()(ids)}`;
  for (const r of rows) if (isChatTtl(r.d)) out.set(Number(r.id), r.d);
  return out;
}

/** Set the lifetime; messages already older go at the next sweep (run now). */
export async function setChatTtl(userId: number, days: ChatTtl): Promise<void> {
  if (!dbAvailable()) return;
  if (!isChatTtl(days)) throw new RangeError("Unsupported chat retention policy");
  await ensurePrivacySchema();
  await sql()`
    INSERT INTO client_privacy ${sql()({ tg_user_id: userId, chat_ttl_days: days })}
    ON CONFLICT (tg_user_id) DO UPDATE SET chat_ttl_days = EXCLUDED.chat_ttl_days,
      updated_at = now()`;
  if (days > 0) await purgeDisappearingMessages(userId);
}

async function tablesPresent(names: string[]): Promise<Set<string>> {
  const rows = await sql()<{ t: string | null }[]>`
    SELECT to_regclass(n)::text AS t FROM unnest(${sql().array(names)}::text[]) AS n`;
  return new Set(rows.map((r) => r.t).filter((t): t is string => !!t));
}

/** Delete messages past each guest's chosen lifetime (one guest, or everyone). */
export async function purgeDisappearingMessages(onlyUser?: number): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensurePrivacySchema();
  const s = sql();
  const has = await tablesPresent([
    "model_chat_messages",
    "model_chats",
    "model_chat_relay",
    "client_messages",
    "clients",
  ]);
  const who = onlyUser ?? null;
  let n = 0;
  if (has.has("model_chat_messages") && has.has("model_chats")) {
    const r = await s`
      DELETE FROM model_chat_messages m
      USING model_chats c, client_privacy p
      WHERE m.chat_id = c.id AND p.tg_user_id = c.client_tg_id AND p.chat_ttl_days > 0
        AND (${who}::bigint IS NULL OR p.tg_user_id = ${who}::bigint)
        AND m.created_at < now() - make_interval(days => p.chat_ttl_days)`;
    n += r.count;
  }
  if (has.has("model_chat_relay") && has.has("model_chats")) {
    // A relay row is a routing pointer to a Telegram message. Once its age
    // exceeds the guest's TTL it must not keep an old Reply button alive.
    await s`
      DELETE FROM model_chat_relay r
      USING model_chats c, client_privacy p
      WHERE r.chat_id = c.id AND p.tg_user_id = c.client_tg_id AND p.chat_ttl_days > 0
        AND (${who}::bigint IS NULL OR p.tg_user_id = ${who}::bigint)
        AND r.created_at < now() - make_interval(days => p.chat_ttl_days)`;
  }
  if (has.has("client_messages") && has.has("clients")) {
    const r = await s`
      DELETE FROM client_messages m
      USING clients cl, client_privacy p
      WHERE m.client_id = cl.id AND cl.tg_user_id = p.tg_user_id AND p.chat_ttl_days > 0
        AND (${who}::bigint IS NULL OR p.tg_user_id = ${who}::bigint)
        AND m.created_at < now() - make_interval(days => p.chat_ttl_days)`;
    n += r.count;
  }
  return n;
}

export type ErasedChatHistory = {
  modelChatMessages: number;
  conciergeMessages: number;
  total: number;
  invalidated: {
    activeChatPointers: number;
    relayPointers: number;
    closedChats: number;
  };
  wasNoop: boolean;
};

export type PrivacyEraseOperation = {
  receiptId: string;
  requestedAt: string;
  completedAt: string;
};

export type EraseMyChatHistoryResult = ErasedChatHistory & {
  operation: PrivacyEraseOperation;
};

/**
 * Explicitly erase a guest's chat history without touching the guest account.
 *
 * This is intentionally separate from the scheduled TTL sweep: callers must
 * invoke it directly, and it only targets rows owned by the supplied Telegram
 * user. Repeating the call is safe and returns zero for already erased rows.
 */
export async function eraseMyChatHistory(userId: number): Promise<EraseMyChatHistoryResult> {
  const operation = {
    receiptId: globalThis.crypto.randomUUID(),
    requestedAt: new Date().toISOString(),
  };
  const empty: ErasedChatHistory = {
    modelChatMessages: 0,
    conciergeMessages: 0,
    total: 0,
    invalidated: { activeChatPointers: 0, relayPointers: 0, closedChats: 0 },
    wasNoop: true,
  };
  if (!dbAvailable()) {
    return {
      ...empty,
      operation: { ...operation, completedAt: new Date().toISOString() },
    };
  }
  await ensurePrivacySchema();
  const has = await tablesPresent([
    "model_chat_messages",
    "model_chats",
    "model_chat_active",
    "model_chat_relay",
    "client_messages",
    "clients",
    "privacy_erase_receipts",
  ]);
  const s = sql();

  const erased = await s.begin(async (tx) => {
    // Serialize concurrent erase requests for this person. The operation is
    // deliberately repeat-safe: a retry sees no owned rows and returns a
    // truthful no-op instead of duplicating or resurrecting anything.
    await tx`SELECT pg_advisory_xact_lock(${userId}::bigint)`;
    let modelChatMessages = 0;
    let conciergeMessages = 0;
    let activeChatPointers = 0;
    let relayPointers = 0;
    let closedChats = 0;
    if (has.has("model_chat_active") && has.has("model_chats")) {
      const result = await tx`
        DELETE FROM model_chat_active a
        USING model_chats c
        WHERE a.chat_id = c.id AND a.tg_user_id = ${userId} AND c.client_tg_id = ${userId}`;
      activeChatPointers = result.count;
    }
    if (has.has("model_chat_relay") && has.has("model_chats")) {
      const result = await tx`
        DELETE FROM model_chat_relay r
        USING model_chats c
        WHERE r.chat_id = c.id AND c.client_tg_id = ${userId}`;
      relayPointers = result.count;
    }
    if (has.has("model_chat_messages") && has.has("model_chats")) {
      const result = await tx`
        DELETE FROM model_chat_messages m
        USING model_chats c
        WHERE m.chat_id = c.id AND c.client_tg_id = ${userId}`;
      modelChatMessages = result.count;
    }
    if (has.has("client_messages") && has.has("clients")) {
      const result = await tx`
        DELETE FROM client_messages m
        USING clients c
        WHERE m.client_id = c.id AND c.tg_user_id = ${userId}`;
      conciergeMessages = result.count;
    }
    if (has.has("model_chats")) {
      // Old Telegram buttons contain only the chat UUID. Close the owned
      // conversation after erase so those stale controls cannot reactivate a
      // routing pointer or append a new message after the receipt completes.
      const result = await tx`
        UPDATE model_chats SET status = 'closed'
        WHERE client_tg_id = ${userId} AND status <> 'closed'`;
      closedChats = result.count;
    }
    const completedAt = new Date().toISOString();
    if (has.has("privacy_erase_receipts")) {
      await tx`
        INSERT INTO privacy_erase_receipts
           (receipt_id, tg_user_id, requested_at, completed_at, model_chat_messages,
            concierge_messages, active_chat_pointers, relay_pointers, closed_chats, no_op)
        VALUES
           (${operation.receiptId}::uuid, ${userId}, ${operation.requestedAt}::timestamptz,
            ${completedAt}::timestamptz, ${modelChatMessages}, ${conciergeMessages},
            ${activeChatPointers}, ${relayPointers}, ${closedChats},
            ${modelChatMessages === 0 && conciergeMessages === 0 && activeChatPointers === 0 && relayPointers === 0 && closedChats === 0})`;
    }
    return {
      modelChatMessages,
      conciergeMessages,
      activeChatPointers,
      relayPointers,
      closedChats,
      completedAt,
    };
  });

  const total = erased.modelChatMessages + erased.conciergeMessages;
  return {
    modelChatMessages: erased.modelChatMessages,
    conciergeMessages: erased.conciergeMessages,
    total,
    invalidated: {
      activeChatPointers: erased.activeChatPointers,
      relayPointers: erased.relayPointers,
      closedChats: erased.closedChats,
    },
    wasNoop:
      total === 0 &&
      erased.activeChatPointers === 0 &&
      erased.relayPointers === 0 &&
      erased.closedChats === 0,
    operation: {
      receiptId: operation.receiptId,
      requestedAt: operation.requestedAt,
      completedAt: erased.completedAt,
    },
  };
}

export type MyDataSummary = {
  requests: number;
  conciergeMessages: number;
  chats: number;
  chatMessages: number;
  favorites: number;
  payments: number;
  accessGrants: number;
  chatTtlDays: ChatTtl;
};

/** What the app keeps about this guest, counted. */
export async function myDataSummary(userId: number): Promise<MyDataSummary> {
  const empty: MyDataSummary = {
    requests: 0,
    conciergeMessages: 0,
    chats: 0,
    chatMessages: 0,
    favorites: 0,
    payments: 0,
    accessGrants: 0,
    chatTtlDays: DEFAULT_CHAT_TTL_DAYS,
  };
  if (!dbAvailable()) return empty;
  const s = sql();
  const has = await tablesPresent([
    "clients",
    "client_messages",
    "model_chats",
    "model_chat_messages",
    "club_payments",
    "club_access",
  ]);
  const count = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const out = { ...empty, chatTtlDays: await getChatTtl(userId) };
  out.requests = await count(s`SELECT COUNT(*)::int AS n FROM leads WHERE tg_user_id = ${userId}`);
  if (has.has("clients")) {
    out.favorites = await count(s`
      SELECT COALESCE(array_length(favorites, 1), 0)::int AS n FROM clients
      WHERE tg_user_id = ${userId}`);
    if (has.has("client_messages")) {
      out.conciergeMessages = await count(s`
        SELECT COUNT(*)::int AS n FROM client_messages m JOIN clients c ON c.id = m.client_id
        WHERE c.tg_user_id = ${userId}`);
    }
  }
  if (has.has("model_chats")) {
    out.chats = await count(
      s`SELECT COUNT(*)::int AS n FROM model_chats WHERE client_tg_id = ${userId}`,
    );
    if (has.has("model_chat_messages")) {
      out.chatMessages = await count(s`
        SELECT COUNT(*)::int AS n FROM model_chat_messages m JOIN model_chats c ON c.id = m.chat_id
        WHERE c.client_tg_id = ${userId}`);
    }
  }
  if (has.has("club_payments")) {
    out.payments = await count(
      s`SELECT COUNT(*)::int AS n FROM club_payments WHERE tg_user_id = ${userId}`,
    );
  }
  if (has.has("club_access")) {
    out.accessGrants = await count(s`
      SELECT COUNT(*)::int AS n FROM club_access
      WHERE tg_user_id = ${userId} AND expires_at > now()`);
  }
  return out;
}

/** Forget the guest's privacy choice too when the account is erased. */
export async function erasePrivacy(userId: number): Promise<void> {
  if (!dbAvailable()) return;
  await ensurePrivacySchema();
  await sql()`DELETE FROM client_privacy WHERE tg_user_id = ${userId}`;
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Hourly: delete messages past their lifetime. */
export function startPrivacySweeper(): void {
  if (timer || !dbAvailable()) return;
  const sweep = () =>
    withDistributedJobLock("job:privacy-sweep", () => purgeDisappearingMessages())
      .then((result) => {
        if (result.acquired) noteJob("privacy");
        if (result.acquired && result.value)
          console.log(`[privacy] ${result.value} expired message(s) deleted`);
      })
      .catch((e) => {
        noteJob("privacy", e);
        console.error("[privacy] sweep failed:", e);
      });
  setTimeout(sweep, 2 * 60_000).unref?.();
  timer = setInterval(sweep, 60 * 60_000);
  timer.unref?.();
}
