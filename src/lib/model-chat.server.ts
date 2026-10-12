import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isAdminUser, requireAdmin, verifyInitData } from "@/server/telegram-auth";
import { dbAvailable, getProfileById } from "@/server/db";
import { getAccess, canView } from "@/server/club";
import {
  adminChatList,
  chatMessages,
  clientAlias,
  closeChatReports,
  getChat,
  getContacts,
  saveContacts,
  setChatEnabled,
  setChatStatus,
  storeChatMessage,
  type AdminChatRow,
} from "@/server/model-chat";
import {
  checkContacts,
  isVisibility,
  type ContactVisibility,
  type ProfileContacts,
} from "./contacts";
import { getListing } from "@/server/listings";
import { botSend } from "@/server/listing-actions";
import { escapeHtml } from "@/server/inquiry";

// Server functions for profile contacts and the client ⇄ model chat
// (src/server/model-chat.ts): the guest-facing contacts reveal and the admin
// panel (contacts editor, conversations archive).

const INIT_DATA = z.string().max(16_384);
const ID = z.string().uuid();

export type ContactsReveal =
  { ok: true; contacts: ProfileContacts } | { ok: false; reason: "signin" | "club" | "hidden" };

/**
 * Contacts of a profile for the person looking at it. Shown only when the
 * profile's rule allows it: "club" → members whose access covers the profile's
 * city; admins always. "chat" and "agency" never reveal anything here.
 */
export const revealProfileContacts = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: INIT_DATA.default(""), profileId: ID }).parse(d))
  .handler(async ({ data }): Promise<ContactsReveal> => {
    if (!dbAvailable()) return { ok: false, reason: "hidden" };
    const user = data.initData ? verifyInitData(data.initData) : null;
    const [c, prof] = await Promise.all([
      getContacts(data.profileId),
      getProfileById(data.profileId),
    ]);
    if (!c || !prof || prof.status !== "published") return { ok: false, reason: "hidden" };
    const { visibility, ...contacts } = c;
    if (user && isAdminUser(user)) return { ok: true, contacts };
    if (visibility !== "club") return { ok: false, reason: "hidden" };
    if (!user) return { ok: false, reason: "signin" };
    const cities = prof.locations?.length
      ? prof.locations.map((l) => l.city_slug)
      : [prof.city_slug];
    const grants = await getAccess(user.id);
    return canView(grants, cities) ? { ok: true, contacts } : { ok: false, reason: "club" };
  });

// ---------- admin ----------

export type AdminContacts = {
  contacts: ProfileContacts | null;
  visibility: ContactVisibility;
  chatEnabled: boolean;
  /** Who receives the chat messages (null: the agency's own profile, no chat). */
  chatOwner: number | null;
};

export const adminGetContacts = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: INIT_DATA, profileId: ID }).parse(d))
  .handler(async ({ data }): Promise<AdminContacts> => {
    requireAdmin(data.initData);
    const [c, l] = await Promise.all([getContacts(data.profileId), getListing(data.profileId)]);
    const { visibility = "chat", ...contacts } = c ?? {};
    return {
      contacts: c ? (contacts as ProfileContacts) : null,
      visibility: visibility as ContactVisibility,
      chatEnabled: l?.chat_enabled !== false,
      chatOwner: l?.owner_tg_id ?? null,
    };
  });

export const adminSaveContacts = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: INIT_DATA,
        profileId: ID,
        telegram: z.string().max(100).default(""),
        phone: z.string().max(40).default(""),
        whatsapp: z.string().max(40).default(""),
        other: z.string().max(400).default(""),
        visibility: z.string().refine(isVisibility),
        chatEnabled: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ ok: true; contacts: ProfileContacts }> => {
    const admin = requireAdmin(data.initData);
    const { contacts, errors } = checkContacts(data);
    if (errors.length) throw new Error(errors.join("; "));
    await saveContacts(data.profileId, contacts, data.visibility as ContactVisibility, admin.id);
    if (data.chatEnabled !== undefined) await setChatEnabled(data.profileId, data.chatEnabled);
    return { ok: true, contacts };
  });

export type AdminChatsOverview = { dbReady: boolean; chats: AdminChatRow[] };

export const adminListChats = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: INIT_DATA }).parse(d))
  .handler(async ({ data }): Promise<AdminChatsOverview> => {
    requireAdmin(data.initData);
    if (!dbAvailable()) return { dbReady: false, chats: [] };
    return { dbReady: true, chats: await adminChatList(150) };
  });

export type AdminChatMessage = {
  id: number;
  sender: "client" | "model" | "system";
  text: string;
  media: string | null;
  delivered: boolean;
  flagged: string | null;
  at: string;
};

export const adminChatMessages = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: INIT_DATA, chatId: ID }).parse(d))
  .handler(async ({ data }): Promise<{ alias: string; messages: AdminChatMessage[] }> => {
    requireAdmin(data.initData);
    const msgs = await chatMessages(data.chatId, 300);
    return {
      alias: clientAlias(data.chatId),
      messages: msgs.map((m) => ({
        id: m.id,
        sender: m.sender,
        text: m.text,
        media: m.media,
        delivered: m.delivered,
        flagged: m.flagged,
        at: new Date(m.created_at).toISOString(),
      })),
    };
  });

export const adminSetChatStatus = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: INIT_DATA, chatId: ID, status: z.enum(["open", "closed"]) }).parse(d),
  )
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    const chat = await getChat(data.chatId);
    if (!chat) throw new Error("Переписка не найдена");
    await setChatStatus(data.chatId, data.status);
    await closeChatReports(data.chatId);
    await storeChatMessage({
      chatId: data.chatId,
      sender: "system",
      text:
        data.status === "closed"
          ? "Переписка закрыта модератором"
          : "Переписка открыта модератором",
    });
    if (data.status === "closed" && chat.status !== "closed") {
      await botSend(
        chat.client_tg_id,
        `Переписка с ${escapeHtml(chat.profile_name)} закрыта модератором.`,
      );
      await botSend(
        chat.recipient_tg_id,
        `Переписка «${clientAlias(chat.id)} · анкета ${escapeHtml(chat.profile_name)}» закрыта модератором.`,
      );
    }
    return { ok: true as const };
  });
