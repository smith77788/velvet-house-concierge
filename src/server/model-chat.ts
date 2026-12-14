import crypto from "node:crypto";
import { FRESH_DAYS } from "@/lib/freshness";
import { dbAvailable, sql } from "./db";
import { ensureListingSchema } from "./listings";
import { adminIds, adminIdsWith, hasPerm } from "./telegram-auth";
import {
  EMPTY_CONTACTS,
  hasContacts,
  isVisibility,
  type ContactVisibility,
  type ProfileContacts,
} from "@/lib/contacts";

// Private contacts of a profile and the anonymous client ⇄ model chat.
//
// Contacts live in their own table (never in `profiles`, whose rows are read
// with SELECT * in many places) and are shown only according to the profile's
// visibility: admins always; club members when it is "club"; a client in the
// chat only when the model presses "share contacts" herself.
//
// The chat goes through the bot. A client opens it from a profile (deep link
// ?start=m_<profile id>), writes to the bot, and the bot passes each message to
// whoever answers for the profile (the model for her own profile, the agency
// for an agency's one, the agency team when nobody else does) and back. Neither side sees the other's Telegram
// account. Every message is stored here for safety and complaint handling and
// deleted CHAT_RETENTION_DAYS after the chat goes quiet.

export type ChatStatus = "open" | "blocked" | "closed";

export type ModelChat = {
  id: string;
  profile_id: string;
  profile_name: string;
  client_tg_id: number;
  client_name: string;
  recipient_tg_id: number;
  status: ChatStatus;
  contacts_shared_at: Date | null;
  created_at: Date;
  last_at: Date;
  last_client_at: Date | null;
  last_model_at: Date | null;
  /** Client messages since the model's last answer (anti-spam limit). */
  unanswered: number;
};

export type ChatSender = "client" | "model" | "system";

export type ChatMessage = {
  id: number;
  chat_id: string;
  sender: ChatSender;
  text: string;
  media: string | null;
  file_id: string | null;
  delivered: boolean;
  flagged: string | null;
  created_at: Date;
};

/** A client may write this many messages in a row before the model answers. */
export const MAX_UNANSWERED = 5;
/** New conversations one client may start per day (stops mass mailing). */
export const MAX_NEW_CHATS_PER_DAY = 10;
/** The model is reminded once when a client has waited this long. */
export const NUDGE_AFTER_HOURS = 3;

export function chatRetentionDays(): number {
  const n = Number(process.env.CHAT_RETENTION_DAYS ?? 180);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 180;
}

let _schema: Promise<void> | null = null;

export function ensureModelChatSchema(): Promise<void> {
  if (!_schema) {
    const s = sql();
    _schema = (async () => {
      await ensureListingSchema();
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS chat_enabled BOOLEAN NOT NULL DEFAULT true`;
      // The model's own Telegram account answering for a profile the agency
      // placed (linked by an invite link from the admin), and that link's token.
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS chat_tg_id BIGINT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS chat_invite_token TEXT`;
      await s`
        CREATE TABLE IF NOT EXISTS profile_contacts (
          profile_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
          telegram TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          whatsapp TEXT NOT NULL DEFAULT '',
          other TEXT NOT NULL DEFAULT '',
          visibility TEXT NOT NULL DEFAULT 'chat',
          updated_by BIGINT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS model_chats (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          client_tg_id BIGINT NOT NULL,
          client_name TEXT NOT NULL DEFAULT '',
          recipient_tg_id BIGINT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          contacts_shared_at TIMESTAMPTZ,
          nudged_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          last_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          last_client_at TIMESTAMPTZ,
          last_model_at TIMESTAMPTZ,
          unanswered INT NOT NULL DEFAULT 0,
          UNIQUE (profile_id, client_tg_id)
        )
      `;
      // Last message each side has seen in the app (unread badges).
      await s`ALTER TABLE model_chats ADD COLUMN IF NOT EXISTS client_read_id BIGINT NOT NULL DEFAULT 0`;
      await s`ALTER TABLE model_chats ADD COLUMN IF NOT EXISTS model_read_id BIGINT NOT NULL DEFAULT 0`;
      await s`CREATE INDEX IF NOT EXISTS idx_model_chats_recipient ON model_chats(recipient_tg_id, last_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_model_chats_client ON model_chats(client_tg_id, last_at DESC)`;
      await s`
        CREATE TABLE IF NOT EXISTS model_chat_messages (
          id BIGSERIAL PRIMARY KEY,
          chat_id UUID NOT NULL REFERENCES model_chats(id) ON DELETE CASCADE,
          sender TEXT NOT NULL,
          text TEXT NOT NULL DEFAULT '',
          media TEXT,
          file_id TEXT,
          delivered BOOLEAN NOT NULL DEFAULT true,
          flagged TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_model_chat_messages_chat ON model_chat_messages(chat_id, id)`;
      // Telegram message (in the chat of `tg_chat_id`) → conversation, so a
      // Reply to any relayed message lands in the right conversation.
      await s`
        CREATE TABLE IF NOT EXISTS model_chat_relay (
          tg_chat_id BIGINT NOT NULL,
          tg_message_id BIGINT NOT NULL,
          chat_id UUID NOT NULL REFERENCES model_chats(id) ON DELETE CASCADE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (tg_chat_id, tg_message_id)
        )
      `;
      // Which side a Reply to this relayed message speaks for (null: by role).
      await s`ALTER TABLE model_chat_relay ADD COLUMN IF NOT EXISTS side TEXT`;
      // The conversation a person's plain messages currently go to.
      await s`
        CREATE TABLE IF NOT EXISTS model_chat_active (
          tg_user_id BIGINT PRIMARY KEY,
          chat_id UUID NOT NULL REFERENCES model_chats(id) ON DELETE CASCADE,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS model_chat_reports (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          chat_id UUID NOT NULL REFERENCES model_chats(id) ON DELETE CASCADE,
          reporter_tg_id BIGINT NOT NULL,
          side TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

// ---------- contacts ----------

export type StoredContacts = ProfileContacts & { visibility: ContactVisibility };

export async function getContacts(profileId: string): Promise<StoredContacts | null> {
  await ensureModelChatSchema();
  const [row] = await sql()<(ProfileContacts & { visibility: string })[]>`
    SELECT telegram, phone, whatsapp, other, visibility
    FROM profile_contacts WHERE profile_id = ${profileId}`;
  if (!row) return null;
  return {
    telegram: row.telegram,
    phone: row.phone,
    whatsapp: row.whatsapp,
    other: row.other,
    visibility: isVisibility(row.visibility) ? row.visibility : "chat",
  };
}

/** Save (or clear, when every field is empty) a profile's contacts. */
export async function saveContacts(
  profileId: string,
  c: ProfileContacts,
  visibility: ContactVisibility,
  by: number | null,
): Promise<void> {
  await ensureModelChatSchema();
  const s = sql();
  if (!hasContacts(c)) {
    await s`DELETE FROM profile_contacts WHERE profile_id = ${profileId}`;
    return;
  }
  await s`
    INSERT INTO profile_contacts ${s({
      profile_id: profileId,
      telegram: c.telegram,
      phone: c.phone,
      whatsapp: c.whatsapp,
      other: c.other,
      visibility,
      updated_by: by,
    })}
    ON CONFLICT (profile_id) DO UPDATE SET
      telegram = EXCLUDED.telegram, phone = EXCLUDED.phone, whatsapp = EXCLUDED.whatsapp,
      other = EXCLUDED.other, visibility = EXCLUDED.visibility,
      updated_by = EXCLUDED.updated_by, updated_at = now()`;
}

export type PublicChatFlags = {
  /** A client can write to this profile through the bot. */
  chat: boolean;
  /** Contacts exist and are shown under this rule; null when there are none. */
  contacts: ContactVisibility | null;
};

/** Per profile: is the chat open and how contacts are shown (no contact data). */
export async function listChatFlags(ids: string[]): Promise<Map<string, PublicChatFlags>> {
  const out = new Map<string, PublicChatFlags>();
  if (!ids.length || !dbAvailable()) return out;
  await ensureModelChatSchema();
  const rows = await sql()<
    { id: string; chat: boolean; visibility: string | null; blocked: boolean | null }[]
  >`
    SELECT p.id,
           p.chat_enabled AS chat,
           c.visibility,
           pa.blocked
    FROM profiles p
    LEFT JOIN profile_contacts c ON c.profile_id = p.id
    LEFT JOIN partners pa ON pa.tg_user_id = p.owner_tg_id
    WHERE p.id IN ${sql()(ids)}`;
  for (const r of rows) {
    out.set(r.id, {
      chat: r.chat && !r.blocked,
      contacts: isVisibility(r.visibility) ? r.visibility : null,
    });
  }
  return out;
}

export async function setChatEnabled(profileId: string, on: boolean): Promise<void> {
  await ensureModelChatSchema();
  await sql()`UPDATE profiles SET chat_enabled = ${on} WHERE id = ${profileId}`;
}

// ---------- conversations ----------

/**
 * recipient_tg_id of a conversation nobody personally answers for (a profile
 * the agency imported): every admin receives it and any of them may answer.
 */
export const TEAM = 0;

/** Telegram accounts that receive the client's messages. */
export function responders(chat: Pick<ModelChat, "recipient_tg_id" | "client_tg_id">): number[] {
  if (chat.recipient_tg_id !== TEAM) return [chat.recipient_tg_id];
  const team = chatTeam();
  const others = team.filter((id) => id !== chat.client_tg_id);
  // An admin writing to an agency profile from their own account (checking how
  // it works) still gets the message: a Reply to it answers as the profile.
  return others.length ? others : team;
}

/** Who answers clients for the agency: owners and managers who work the leads. */
export function chatTeam(): number[] {
  return adminIdsWith("leads");
}

/**
 * The agency team, when the model herself could not be reached in the bot
 * (never started it, or blocked it): her clients are not left unanswered.
 */
export function fallbackResponders(
  chat: Pick<ModelChat, "recipient_tg_id" | "client_tg_id">,
): number[] {
  return chatTeam().filter((id) => id !== chat.client_tg_id && id !== chat.recipient_tg_id);
}

/**
 * The side a person acts on: their own role, or the profile's side for the
 * agency team, who may answer any conversation on the model's behalf.
 */
export function actorSide(
  chat: Pick<ModelChat, "recipient_tg_id" | "client_tg_id">,
  userId: number,
): "client" | "model" | null {
  return roleOf(chat, userId) ?? (hasPerm(userId, "leads") ? "model" : null);
}

/** The side a person is on in a conversation, or null when not a participant. */
export function roleOf(
  chat: Pick<ModelChat, "recipient_tg_id" | "client_tg_id">,
  userId: number,
): "client" | "model" | null {
  if (chat.client_tg_id === userId) return "client";
  if (chat.recipient_tg_id === userId) return "model";
  // Agency-handled chats belong to the team that works the leads, not to every
  // staff member: a manager who only edits texts must not read guests' chats.
  if (chat.recipient_tg_id === TEAM && chatTeam().includes(userId)) return "model";
  return null;
}

const chatCols = () => sql()`
  c.id, c.profile_id, p.name AS profile_name, c.client_tg_id, c.client_name,
  c.recipient_tg_id, c.status, c.contacts_shared_at, c.created_at, c.last_at,
  c.last_client_at, c.last_model_at, c.unanswered`;

function normChat(r: ModelChat): ModelChat {
  return {
    ...r,
    client_tg_id: Number(r.client_tg_id),
    recipient_tg_id: Number(r.recipient_tg_id),
  };
}

export async function getChat(id: string): Promise<ModelChat | null> {
  await ensureModelChatSchema();
  const [row] = await sql()<ModelChat[]>`
    SELECT ${chatCols()} FROM model_chats c JOIN profiles p ON p.id = c.profile_id
    WHERE c.id = ${id}`;
  return row ? normChat(row) : null;
}

/** Short anonymous name of the client for the model: "Гость A7F3". */
export function clientAlias(chatId: string): string {
  return (
    "Гость " + crypto.createHash("sha256").update(chatId).digest("hex").slice(0, 4).toUpperCase()
  );
}

export type ChatTarget = {
  profileId: string;
  name: string;
  recipient: number;
  published: boolean;
};

/**
 * Who answers for a profile in the chat, or why nobody can: the model linked
 * by invite, else the profile's owner (the model or a partner agency), else
 * the agency team.
 */
export async function chatTarget(
  profileId: string,
): Promise<{ ok: true; target: ChatTarget } | { ok: false; reason: "missing" | "off" }> {
  await ensureModelChatSchema();
  const [row] = await sql()<
    {
      id: string;
      name: string;
      status: string;
      chat_enabled: boolean;
      chat_tg_id: string | null;
      owner_tg_id: string | null;
      blocked: boolean | null;
    }[]
  >`
    SELECT p.id, p.name, p.status, p.chat_enabled, p.chat_tg_id, p.owner_tg_id, pa.blocked
    FROM profiles p LEFT JOIN partners pa ON pa.tg_user_id = p.owner_tg_id
    WHERE p.id = ${profileId}
      AND p.status = 'published'
      AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND p.updated_at <= now()`;
  if (!row) return { ok: false, reason: "missing" };
  if (!row.chat_enabled || row.blocked) return { ok: false, reason: "off" };
  return {
    ok: true,
    target: {
      profileId: row.id,
      name: row.name,
      recipient: chatResponderOf(row),
      published: true,
    },
  };
}

/**
 * Who answers a profile's chat: the model's bound account, else the person
 * who placed it, else the agency team. A profile placed by an owner or a
 * manager is the agency's own, so the whole team gets its messages.
 */
export function chatResponderOf(p: {
  chat_tg_id: string | number | null;
  owner_tg_id: string | number | null;
}): number {
  if (p.chat_tg_id) return Number(p.chat_tg_id);
  if (p.owner_tg_id && !adminIds().includes(Number(p.owner_tg_id))) return Number(p.owner_tg_id);
  return TEAM;
}

/** A one-time link token that binds the model's Telegram account to a profile. */
export async function createChatInvite(profileId: string): Promise<string> {
  await ensureModelChatSchema();
  const token = crypto.randomBytes(12).toString("base64url");
  await sql()`UPDATE profiles SET chat_invite_token = ${token} WHERE id = ${profileId}`;
  return token;
}

/** Use an invite: this account now answers the profile's chat. */
export async function acceptChatInvite(
  token: string,
  userId: number,
): Promise<{ id: string; name: string } | null> {
  await ensureModelChatSchema();
  const [row] = await sql()<{ id: string; name: string }[]>`
    UPDATE profiles SET chat_tg_id = ${userId}, chat_invite_token = NULL
    WHERE chat_invite_token = ${token} RETURNING id, name`;
  if (!row) return null;
  // Open conversations follow the new responder.
  await sql()`UPDATE model_chats SET recipient_tg_id = ${userId} WHERE profile_id = ${row.id}`;
  return row;
}

/** Unlink the model's account; the chat goes back to the owner or the team. */
export async function unlinkChatResponder(profileId: string): Promise<void> {
  await ensureModelChatSchema();
  const [p] = await sql()<{ owner_tg_id: string | null }[]>`
    UPDATE profiles SET chat_tg_id = NULL, chat_invite_token = NULL WHERE id = ${profileId}
    RETURNING owner_tg_id`;
  const to = chatResponderOf({ chat_tg_id: null, owner_tg_id: p?.owner_tg_id ?? null });
  await sql()`UPDATE model_chats SET recipient_tg_id = ${to} WHERE profile_id = ${profileId}`;
}

export async function chatResponder(
  profileId: string,
): Promise<{ linked: number | null; owner: number | null; invite: string | null }> {
  await ensureModelChatSchema();
  const [r] = await sql()<
    { chat_tg_id: string | null; owner_tg_id: string | null; chat_invite_token: string | null }[]
  >`SELECT chat_tg_id, owner_tg_id, chat_invite_token FROM profiles WHERE id = ${profileId}`;
  return {
    linked: r?.chat_tg_id ? Number(r.chat_tg_id) : null,
    owner: r?.owner_tg_id ? Number(r.owner_tg_id) : null,
    invite: r?.chat_invite_token ?? null,
  };
}

/** New conversations this client started in the last 24 hours. */
export async function newChatsToday(clientId: number): Promise<number> {
  await ensureModelChatSchema();
  const [r] = await sql()<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM model_chats
    WHERE client_tg_id = ${clientId} AND created_at > now() - interval '24 hours'`;
  return r?.n ?? 0;
}

/** The existing conversation of this client about this profile, or a new one. */
export async function openChat(
  t: ChatTarget,
  client: { id: number; name: string },
): Promise<{ chat: ModelChat; created: boolean }> {
  await ensureModelChatSchema();
  const s = sql();
  const inserted = await s<{ id: string }[]>`
    INSERT INTO model_chats ${s({
      profile_id: t.profileId,
      client_tg_id: client.id,
      client_name: client.name.slice(0, 64),
      recipient_tg_id: t.recipient,
    })}
    ON CONFLICT (profile_id, client_tg_id) DO NOTHING RETURNING id`;
  if (!inserted.length) {
    // Ownership of a profile can move (agency → model): follow it.
    await s`UPDATE model_chats SET recipient_tg_id = ${t.recipient}
      WHERE profile_id = ${t.profileId} AND client_tg_id = ${client.id}`;
  }
  const [row] = await s<{ id: string }[]>`
    SELECT id FROM model_chats WHERE profile_id = ${t.profileId} AND client_tg_id = ${client.id}`;
  const chat = await getChat(row.id);
  return { chat: chat!, created: inserted.length > 0 };
}

export async function setActive(userId: number, chatId: string): Promise<void> {
  await ensureModelChatSchema();
  await sql()`
    INSERT INTO model_chat_active (tg_user_id, chat_id) VALUES (${userId}, ${chatId})
    ON CONFLICT (tg_user_id) DO UPDATE SET chat_id = EXCLUDED.chat_id, updated_at = now()`;
}

export async function clearActive(userId: number): Promise<boolean> {
  await ensureModelChatSchema();
  const rows =
    await sql()`DELETE FROM model_chat_active WHERE tg_user_id = ${userId} RETURNING chat_id`;
  return rows.length > 0;
}

/** The conversation a user's plain messages go to now (open ones only). */
export async function activeChat(userId: number): Promise<ModelChat | null> {
  await ensureModelChatSchema();
  const [row] = await sql()<{ chat_id: string }[]>`
    SELECT chat_id FROM model_chat_active WHERE tg_user_id = ${userId}`;
  if (!row) return null;
  const chat = await getChat(row.chat_id);
  if (!chat || !roleOf(chat, userId)) {
    await clearActive(userId);
    return null;
  }
  return chat;
}

export async function rememberChatRelay(
  tgChatId: number,
  tgMessageId: number,
  chatId: string,
  /** The side the receiver answers for: "model" under a client's message. */
  side: "client" | "model" | null = null,
): Promise<void> {
  await ensureModelChatSchema();
  await sql()`
    INSERT INTO model_chat_relay (tg_chat_id, tg_message_id, chat_id, side)
    VALUES (${tgChatId}, ${tgMessageId}, ${chatId}, ${side}) ON CONFLICT DO NOTHING`;
}

/** The conversation a Reply belongs to and the side it was relayed for. */
export async function relayForReply(
  tgChatId: number,
  tgMessageId: number,
): Promise<{ chat: ModelChat; side: "client" | "model" | null } | null> {
  await ensureModelChatSchema();
  const [row] = await sql()<{ chat_id: string; side: string | null }[]>`
    SELECT chat_id, side FROM model_chat_relay
    WHERE tg_chat_id = ${tgChatId} AND tg_message_id = ${tgMessageId}`;
  if (!row) return null;
  const chat = await getChat(row.chat_id);
  if (!chat) return null;
  return { chat, side: row.side === "client" || row.side === "model" ? row.side : null };
}

export async function chatForReply(
  tgChatId: number,
  tgMessageId: number,
): Promise<ModelChat | null> {
  await ensureModelChatSchema();
  const [row] = await sql()<{ chat_id: string }[]>`
    SELECT chat_id FROM model_chat_relay
    WHERE tg_chat_id = ${tgChatId} AND tg_message_id = ${tgMessageId}`;
  return row ? getChat(row.chat_id) : null;
}

/** Archive a message and update the conversation's counters. */
export async function storeChatMessage(m: {
  chatId: string;
  sender: ChatSender;
  text: string;
  media?: string | null;
  fileId?: string | null;
  delivered?: boolean;
  flagged?: string | null;
}): Promise<void> {
  await ensureModelChatSchema();
  const s = sql();
  await s`INSERT INTO model_chat_messages ${s({
    chat_id: m.chatId,
    sender: m.sender,
    text: m.text.slice(0, 8000),
    media: m.media ?? null,
    file_id: m.fileId ?? null,
    delivered: m.delivered ?? true,
    flagged: m.flagged ?? null,
  })}`;
  if (m.sender === "client")
    await s`UPDATE model_chats SET last_at = now(), last_client_at = now(),
      unanswered = unanswered + 1 WHERE id = ${m.chatId}`;
  else if (m.sender === "model")
    await s`UPDATE model_chats SET last_at = now(), last_model_at = now(), unanswered = 0,
      nudged_at = NULL WHERE id = ${m.chatId}`;
  else await s`UPDATE model_chats SET last_at = now() WHERE id = ${m.chatId}`;
}

export async function setChatStatus(id: string, status: ChatStatus): Promise<void> {
  await ensureModelChatSchema();
  await sql()`UPDATE model_chats SET status = ${status} WHERE id = ${id}`;
  if (status !== "open") await sql()`DELETE FROM model_chat_active WHERE chat_id = ${id}`;
}

export async function markContactsShared(id: string): Promise<void> {
  await ensureModelChatSchema();
  await sql()`UPDATE model_chats SET contacts_shared_at = now() WHERE id = ${id}`;
}

export async function chatMessages(chatId: string, limit = 50): Promise<ChatMessage[]> {
  await ensureModelChatSchema();
  const rows = await sql()<ChatMessage[]>`
    SELECT * FROM (
      SELECT * FROM model_chat_messages WHERE chat_id = ${chatId} ORDER BY id DESC LIMIT ${limit}
    ) t ORDER BY id`;
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

/** Conversations of one person, as a client and as a recipient. */
export async function chatsOf(userId: number, limit = 20): Promise<ModelChat[]> {
  await ensureModelChatSchema();
  const rows = await sql()<ModelChat[]>`
    SELECT ${chatCols()} FROM model_chats c JOIN profiles p ON p.id = c.profile_id
    WHERE c.client_tg_id = ${userId} OR c.recipient_tg_id = ${userId}
      OR (c.recipient_tg_id = ${TEAM} AND ${chatTeam().includes(userId)})
    ORDER BY c.last_at DESC LIMIT ${limit}`;
  return rows.map(normChat);
}

export type AppChatRow = {
  id: string;
  profileId: string;
  role: "client" | "model";
  title: string;
  status: ChatStatus;
  lastText: string;
  lastSender: ChatSender | null;
  lastAt: string;
  unread: number;
};

/** Conversations of one person for the in-app list, with unread counts. */
export async function appChatList(userId: number, limit = 50): Promise<AppChatRow[]> {
  await ensureModelChatSchema();
  const rows = await sql()<
    {
      id: string;
      profile_id: string;
      profile_name: string;
      client_tg_id: string;
      status: ChatStatus;
      last_at: Date;
      last_text: string | null;
      last_media: string | null;
      last_sender: ChatSender | null;
      unread: number;
    }[]
  >`
    SELECT c.id, c.profile_id, p.name AS profile_name, c.client_tg_id, c.status, c.last_at,
      lm.text AS last_text, lm.media AS last_media, lm.sender AS last_sender,
      (SELECT COUNT(*)::int FROM model_chat_messages m
        WHERE m.chat_id = c.id
          AND m.sender = CASE WHEN c.client_tg_id = ${userId} THEN 'model' ELSE 'client' END
          AND m.id > CASE WHEN c.client_tg_id = ${userId} THEN c.client_read_id ELSE c.model_read_id END
      ) AS unread
    FROM model_chats c
    JOIN profiles p ON p.id = c.profile_id
    LEFT JOIN LATERAL (
      SELECT text, media, sender FROM model_chat_messages m
      WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1
    ) lm ON true
    WHERE c.client_tg_id = ${userId} OR c.recipient_tg_id = ${userId}
      OR (c.recipient_tg_id = ${TEAM} AND ${chatTeam().includes(userId)})
    ORDER BY c.last_at DESC LIMIT ${limit}`;
  return rows.map((r) => {
    const role = Number(r.client_tg_id) === userId ? "client" : "model";
    return {
      id: r.id,
      profileId: r.profile_id,
      role,
      title: role === "client" ? r.profile_name : `${clientAlias(r.id)} · ${r.profile_name}`,
      status: r.status,
      lastText: r.last_text || (r.last_media ? `[${r.last_media}]` : ""),
      lastSender: r.last_sender,
      lastAt: new Date(r.last_at).toISOString(),
      unread: r.unread,
    };
  });
}

/** Mark through the last fetched message, never a later database snapshot. */
export async function markChatRead(
  chatId: string,
  side: "client" | "model",
  last: number,
): Promise<void> {
  if (!Number.isSafeInteger(last) || last <= 0) return;
  await ensureModelChatSchema();
  const s = sql();
  const marker = s(side === "client" ? "client_read_id" : "model_read_id");
  // This marker is optional. A busy chat row must not hold up the thread
  // response. Skip conflicting row locks in the same statement; do not
  // retry or keep detached writes running after the response.
  await s`
    UPDATE model_chats SET ${marker} = GREATEST(${marker}, ${last})
    WHERE id = (
      SELECT id FROM model_chats WHERE id = ${chatId} AND ${marker} < ${last}
      FOR NO KEY UPDATE SKIP LOCKED
    )`;
}

/** The newest message this side has seen in the app (0 if never opened there). */
export async function chatReadId(chatId: string, side: "client" | "model"): Promise<number> {
  await ensureModelChatSchema();
  const [r] = await sql()<{ id: string }[]>`
    SELECT ${side === "client" ? sql()`client_read_id` : sql()`model_read_id`} AS id
    FROM model_chats WHERE id = ${chatId}`;
  return Number(r?.id ?? 0);
}

/** Messages newer than `afterId` (the app polls with the last id it has). */
export async function chatMessagesAfter(chatId: string, afterId: number): Promise<ChatMessage[]> {
  await ensureModelChatSchema();
  const rows = await sql()<ChatMessage[]>`
    SELECT * FROM model_chat_messages WHERE chat_id = ${chatId} AND id > ${afterId}
    ORDER BY id LIMIT 200`;
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

export async function recordChatReport(
  chatId: string,
  reporter: number,
  side: "client" | "model",
): Promise<boolean> {
  await ensureModelChatSchema();
  const [dup] = await sql()`
    SELECT 1 FROM model_chat_reports
    WHERE chat_id = ${chatId} AND reporter_tg_id = ${reporter} AND status = 'open'`;
  if (dup) return false;
  await sql()`INSERT INTO model_chat_reports (chat_id, reporter_tg_id, side)
    VALUES (${chatId}, ${reporter}, ${side})`;
  return true;
}

export async function closeChatReports(chatId: string): Promise<void> {
  await ensureModelChatSchema();
  await sql()`UPDATE model_chat_reports SET status = 'closed' WHERE chat_id = ${chatId}`;
}

/** Conversations where a client has waited NUDGE_AFTER_HOURS; each is returned once. */
export async function takeChatsToNudge(): Promise<ModelChat[]> {
  await ensureModelChatSchema();
  const ids = await sql()<{ id: string }[]>`
    UPDATE model_chats SET nudged_at = now()
    WHERE status = 'open' AND nudged_at IS NULL AND unanswered > 0
      AND last_client_at < now() - make_interval(hours => ${NUDGE_AFTER_HOURS}::int)
      AND last_client_at > now() - interval '3 days'
    RETURNING id`;
  const out: ModelChat[] = [];
  for (const r of ids) {
    const c = await getChat(r.id);
    if (c) out.push(c);
  }
  return out;
}

/** Delete conversations quiet for longer than the retention period. */
export async function purgeOldChats(): Promise<number> {
  const days = chatRetentionDays();
  if (!days) return 0;
  await ensureModelChatSchema();
  const rows = await sql()`
    DELETE FROM model_chats WHERE last_at < now() - make_interval(days => ${days}::int) RETURNING id`;
  await sql()`DELETE FROM model_chat_relay WHERE created_at < now() - make_interval(days => ${days}::int)`;
  return rows.length;
}

/** /forget: erase every conversation the person took part in as a client. */
export async function eraseClientChats(userId: number): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureModelChatSchema();
  const rows = await sql()`DELETE FROM model_chats WHERE client_tg_id = ${userId} RETURNING id`;
  await sql()`DELETE FROM model_chat_active WHERE tg_user_id = ${userId}`;
  return rows.length;
}

// ---------- admin overview ----------

export type AdminChatRow = {
  id: string;
  profileId: string;
  profileName: string;
  clientAlias: string;
  clientId: number;
  clientName: string;
  recipientId: number;
  status: ChatStatus;
  messages: number;
  flagged: number;
  openReports: number;
  contactsShared: boolean;
  createdAt: string;
  lastAt: string;
};

export async function adminChatList(limit = 100): Promise<AdminChatRow[]> {
  await ensureModelChatSchema();
  const rows = await sql()<(ModelChat & { messages: number; flagged: number; reports: number })[]>`
    SELECT ${chatCols()},
      (SELECT COUNT(*)::int FROM model_chat_messages m WHERE m.chat_id = c.id) AS messages,
      (SELECT COUNT(*)::int FROM model_chat_messages m WHERE m.chat_id = c.id AND m.flagged IS NOT NULL) AS flagged,
      (SELECT COUNT(*)::int FROM model_chat_reports r WHERE r.chat_id = c.id AND r.status = 'open') AS reports
    FROM model_chats c JOIN profiles p ON p.id = c.profile_id
    ORDER BY (SELECT COUNT(*) FROM model_chat_reports r WHERE r.chat_id = c.id AND r.status = 'open') DESC,
             c.last_at DESC
    LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    profileId: r.profile_id,
    profileName: r.profile_name,
    clientAlias: clientAlias(r.id),
    clientId: Number(r.client_tg_id),
    clientName: r.client_name,
    recipientId: Number(r.recipient_tg_id),
    status: r.status,
    messages: r.messages,
    flagged: r.flagged,
    openReports: r.reports,
    contactsShared: !!r.contacts_shared_at,
    createdAt: new Date(r.created_at).toISOString(),
    lastAt: new Date(r.last_at).toISOString(),
  }));
}

export { EMPTY_CONTACTS };
