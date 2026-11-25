import { dbAvailable, getSettings, sql } from "./db";
import { addEvent, ensureCrmSchema, upsertTelegramClient } from "./crm";
import { decryptPii, encryptPii, parseKeyRing } from "./marketing/pii";

// «Хранилище»: a manager's own Telegram chats with clients, in the CRM.
//
// A manager connects the bot in Telegram → Settings → Telegram Business →
// Chatbots. Telegram then sends the bot every message of the chats the
// manager allowed there (all, or only the chosen ones). Each message lands
// on the client's card, so the team sees the whole conversation, not only
// what passed through the agency bot. The bot never writes in these chats.
//
// Privacy:
//  - only connections of our own team are accepted; anyone else is ignored;
//  - message text and its earlier versions are AES-256-GCM encrypted with
//    the MKT_PII_KEYS key ring when it is set ("e:" values), plain otherwise;
//  - a deleted message keeps its content and is only marked deleted: the
//    archive outlives a chat cleared on the phone;
//  - owners read every archive, a manager only their own chats and those of
//    clients assigned to them;
//  - erasing a client card erases its archive (ON DELETE CASCADE).

export const VAULT_DELETED_SETTING = "vault_deleted_notice";
/** How often one client's personal-chat activity is written to their history. */
const EVENT_GAP_HOURS = 6;

let _ready: Promise<void> | null = null;

export function ensureVaultSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureCrmSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS business_connections (
        connection_id TEXT PRIMARY KEY,
        admin_id BIGINT NOT NULL,
        user_chat_id BIGINT,
        can_reply BOOLEAN NOT NULL DEFAULT false,
        is_enabled BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`
      CREATE TABLE IF NOT EXISTS business_messages (
        id BIGSERIAL PRIMARY KEY,
        admin_id BIGINT NOT NULL,
        connection_id TEXT,
        client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        chat_id BIGINT NOT NULL,
        msg_id BIGINT NOT NULL,
        direction TEXT NOT NULL,
        body TEXT,
        media TEXT,
        msg_date TIMESTAMPTZ NOT NULL DEFAULT now(),
        edited_at TIMESTAMPTZ,
        history TEXT[] NOT NULL DEFAULT '{}',
        deleted_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (admin_id, chat_id, msg_id)
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_business_messages_client
      ON business_messages(client_id, msg_date DESC)`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

// ---------- sealing ----------

/** Encrypt when the key ring is configured; "e:" or "p:" prefix tells which. */
export function seal(text: string): string {
  if (parseKeyRing(process.env.MKT_PII_KEYS)) return `e:${encryptPii(text).toString("base64")}`;
  return `p:${text}`;
}

export function unseal(value: string | null | undefined): string {
  if (!value) return "";
  if (value.startsWith("p:")) return value.slice(2);
  if (value.startsWith("e:")) {
    try {
      return decryptPii(Buffer.from(value.slice(2), "base64"));
    } catch {
      return "🔒 (не удалось расшифровать: ключ сменился)";
    }
  }
  return value;
}

export function vaultEncrypted(): boolean {
  return !!parseKeyRing(process.env.MKT_PII_KEYS);
}

// ---------- Telegram shapes (duck-typed, so tests need no grammy) ----------

type TgUserLike = {
  id: number;
  is_bot?: boolean;
  username?: string;
  first_name?: string;
  last_name?: string;
  language_code?: string;
  is_premium?: boolean;
};

export type BusinessMessageLike = {
  message_id: number;
  date: number;
  edit_date?: number;
  business_connection_id?: string;
  chat: { id: number; type: string; username?: string; first_name?: string; last_name?: string };
  from?: TgUserLike;
  text?: string;
  caption?: string;
  photo?: unknown;
  video?: unknown;
  animation?: unknown;
  video_note?: unknown;
  voice?: unknown;
  audio?: unknown;
  document?: unknown;
  sticker?: unknown;
  contact?: unknown;
  location?: unknown;
};

const MEDIA: [keyof BusinessMessageLike, string][] = [
  ["photo", "📷 Фото"],
  ["video", "🎬 Видео"],
  ["animation", "🎞 GIF"],
  ["video_note", "⏺ Кружок"],
  ["voice", "🎤 Голосовое"],
  ["audio", "🎵 Аудио"],
  ["document", "📎 Файл"],
  ["sticker", "Стикер"],
  ["contact", "👤 Контакт"],
  ["location", "📍 Геопозиция"],
];

/** Short label of the attachment, or null for plain text. */
export function mediaLabel(m: BusinessMessageLike): string | null {
  for (const [key, label] of MEDIA) if (m[key]) return label;
  return null;
}

// ---------- connections ----------

export type ConnectionLike = {
  id: string;
  user: TgUserLike;
  user_chat_id: number;
  is_enabled: boolean;
  can_reply?: boolean;
  rights?: { can_reply?: boolean };
};

/**
 * Store a connection of a team member. Returns false (and stores nothing)
 * when the account is not ours: the bot must not archive strangers' chats.
 */
export async function saveConnection(
  c: ConnectionLike,
  isTeam: (id: number) => boolean,
): Promise<boolean> {
  if (!dbAvailable() || !isTeam(c.user.id)) return false;
  await ensureVaultSchema();
  const canReply = !!(c.rights?.can_reply ?? c.can_reply);
  await sql()`
    INSERT INTO business_connections (connection_id, admin_id, user_chat_id, can_reply, is_enabled)
    VALUES (${c.id}, ${c.user.id}, ${c.user_chat_id}, ${canReply}, ${c.is_enabled})
    ON CONFLICT (connection_id) DO UPDATE SET
      admin_id = EXCLUDED.admin_id, user_chat_id = EXCLUDED.user_chat_id,
      can_reply = EXCLUDED.can_reply, is_enabled = EXCLUDED.is_enabled, updated_at = now()`;
  return true;
}

/** The team member behind a connection, or null when it is unknown or off. */
export async function connectionOwner(connectionId: string): Promise<number | null> {
  if (!dbAvailable()) return null;
  await ensureVaultSchema();
  const [r] = await sql()<{ admin_id: number }[]>`
    SELECT admin_id FROM business_connections
    WHERE connection_id = ${connectionId} AND is_enabled`;
  return r ? Number(r.admin_id) : null;
}

// ---------- archiving ----------

async function clientFor(peer: TgUserLike, incoming: boolean): Promise<string> {
  const [known] = await sql()<{ id: string }[]>`
    SELECT id FROM clients WHERE tg_user_id = ${peer.id} LIMIT 1`;
  // A manager writing first must not make the guest look "active": only an
  // incoming message refreshes the card (and creates one if needed).
  if (known && !incoming) return known.id;
  return upsertTelegramClient(
    {
      id: peer.id,
      username: peer.username,
      first_name: peer.first_name,
      last_name: peer.last_name,
      language_code: peer.language_code,
      is_premium: peer.is_premium,
    },
    "личный чат менеджера",
  );
}

export type ArchiveResult = { clientId: string; direction: "in" | "out" } | null;

/**
 * Save one message of a manager's chat (new or edited). Idempotent per
 * (manager, chat, message): a retried update rewrites the same row; an edit
 * keeps the previous text in `history`.
 */
export async function archiveMessage(
  m: BusinessMessageLike,
  adminId: number,
  isTeam: (id: number) => boolean,
): Promise<ArchiveResult> {
  if (!dbAvailable() || m.chat.type !== "private") return null;
  const peerId = m.chat.id;
  // Chats between team members are not client conversations.
  if (peerId === adminId || isTeam(peerId)) return null;
  const incoming = m.from?.id !== adminId;
  if (incoming && m.from?.is_bot) return null;
  await ensureVaultSchema();
  const peer: TgUserLike =
    incoming && m.from
      ? m.from
      : {
          id: peerId,
          username: m.chat.username,
          first_name: m.chat.first_name,
          last_name: m.chat.last_name,
        };
  const clientId = await clientFor(peer, incoming);
  const text = m.text ?? m.caption ?? "";
  const body = text ? seal(text) : null;
  const media = mediaLabel(m);
  const direction = incoming ? "in" : "out";
  const s = sql();
  if (m.edit_date) {
    const [prev] = await s<{ body: string | null }[]>`
      SELECT body FROM business_messages
      WHERE admin_id = ${adminId} AND chat_id = ${peerId} AND msg_id = ${m.message_id}`;
    if (prev) {
      if (unseal(prev.body) !== text)
        await s`UPDATE business_messages SET
            history = (CASE WHEN ${prev.body}::text IS NULL THEN history
              ELSE array_append(history, ${prev.body}::text) END)[GREATEST(1, cardinality(history) - 18):],
            body = ${body}, media = ${media}, edited_at = to_timestamp(${m.edit_date})
          WHERE admin_id = ${adminId} AND chat_id = ${peerId} AND msg_id = ${m.message_id}`;
      return { clientId, direction };
    }
  }
  await s`
    INSERT INTO business_messages
      (admin_id, connection_id, client_id, chat_id, msg_id, direction, body, media, msg_date, edited_at)
    VALUES (${adminId}, ${m.business_connection_id ?? null}, ${clientId}, ${peerId}, ${m.message_id},
      ${direction}, ${body}, ${media}, to_timestamp(${m.date}),
      ${m.edit_date ? new Date(m.edit_date * 1000) : null})
    ON CONFLICT (admin_id, chat_id, msg_id) DO UPDATE SET
      body = EXCLUDED.body, media = EXCLUDED.media, client_id = EXCLUDED.client_id`;
  if (incoming) {
    const [recent] = await s<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM client_events
      WHERE client_id = ${clientId} AND kind = 'manager_chat'
        AND created_at > now() - make_interval(hours => ${EVENT_GAP_HOURS})`;
    if (!recent.n) await addEvent(clientId, "manager_chat", "Написал менеджеру в личный Telegram");
  }
  return { clientId, direction };
}

export type DeletedIncoming = {
  clientId: string;
  name: string;
  text: string;
  media: string | null;
};

/**
 * Mark messages the chat lost as deleted; the content stays. Returns the
 * client's own deleted messages (decrypted), for the manager's notice.
 */
export async function markDeleted(
  adminId: number,
  chatId: number,
  msgIds: number[],
): Promise<DeletedIncoming[]> {
  if (!dbAvailable() || !msgIds.length) return [];
  await ensureVaultSchema();
  const rows = await sql()<
    {
      client_id: string;
      body: string | null;
      media: string | null;
      direction: string;
      name: string;
    }[]
  >`
    UPDATE business_messages b SET deleted_at = now()
    FROM clients c
    WHERE c.id = b.client_id AND b.admin_id = ${adminId} AND b.chat_id = ${chatId}
      AND b.msg_id = ANY(${msgIds}::bigint[]) AND b.deleted_at IS NULL
    RETURNING b.client_id, b.body, b.media, b.direction, c.display_name AS name`;
  return rows
    .filter((r) => r.direction === "in")
    .map((r) => ({ clientId: r.client_id, name: r.name, text: unseal(r.body), media: r.media }));
}

export async function deletedNoticeEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[VAULT_DELETED_SETTING] ?? "").trim() !== "0";
}

// ---------- reading ----------

export type VaultMessage = {
  id: number;
  adminId: number;
  direction: "in" | "out";
  text: string;
  media: string | null;
  at: string;
  edited: boolean;
  /** Earlier versions of an edited message, oldest first. */
  history: string[];
  deleted: boolean;
};

/**
 * A client's archive as one viewer may see it: an owner everything, a
 * manager their own chats, or all of them when the client is theirs.
 */
export async function vaultOf(
  clientId: string,
  viewer: { id: number; owner: boolean },
  limit = 300,
): Promise<VaultMessage[]> {
  if (!dbAvailable()) return [];
  await ensureVaultSchema();
  const s = sql();
  const scope = viewer.owner
    ? s``
    : s`AND (b.admin_id = ${viewer.id} OR c.manager_id = ${viewer.id})`;
  const rows = await s<
    {
      id: string;
      admin_id: number;
      direction: "in" | "out";
      body: string | null;
      media: string | null;
      msg_date: Date;
      edited_at: Date | null;
      history: string[];
      deleted_at: Date | null;
    }[]
  >`
    SELECT b.id, b.admin_id, b.direction, b.body, b.media, b.msg_date, b.edited_at, b.history, b.deleted_at
    FROM business_messages b JOIN clients c ON c.id = b.client_id
    WHERE b.client_id = ${clientId} ${scope}
    ORDER BY b.msg_date DESC, b.msg_id DESC
    LIMIT ${limit}`;
  return rows.reverse().map((r) => ({
    id: Number(r.id),
    adminId: Number(r.admin_id),
    direction: r.direction,
    text: unseal(r.body),
    media: r.media,
    at: new Date(r.msg_date).toISOString(),
    edited: !!r.edited_at,
    history: r.history.map(unseal),
    deleted: !!r.deleted_at,
  }));
}

export type VaultStatus = {
  connected: boolean;
  enabled: boolean;
  canReply: boolean;
  messages: number;
  clients: number;
  lastAt: string | null;
  encrypted: boolean;
};

/** For a manager's /vault: is the connection alive and is anything arriving. */
export async function vaultStatus(adminId: number): Promise<VaultStatus> {
  const empty: VaultStatus = {
    connected: false,
    enabled: false,
    canReply: false,
    messages: 0,
    clients: 0,
    lastAt: null,
    encrypted: vaultEncrypted(),
  };
  if (!dbAvailable()) return empty;
  await ensureVaultSchema();
  const s = sql();
  const [conn] = await s<{ is_enabled: boolean; can_reply: boolean }[]>`
    SELECT is_enabled, can_reply FROM business_connections
    WHERE admin_id = ${adminId} ORDER BY updated_at DESC LIMIT 1`;
  const [st] = await s<{ n: number; clients: number; last_at: Date | null }[]>`
    SELECT COUNT(*)::int AS n, COUNT(DISTINCT client_id)::int AS clients, MAX(msg_date) AS last_at
    FROM business_messages WHERE admin_id = ${adminId}`;
  return {
    ...empty,
    connected: !!conn,
    enabled: !!conn?.is_enabled,
    canReply: !!conn?.can_reply,
    messages: st.n,
    clients: st.clients,
    lastAt: st.last_at ? new Date(st.last_at).toISOString() : null,
  };
}
