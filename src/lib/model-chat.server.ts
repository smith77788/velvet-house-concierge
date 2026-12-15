import { createServerFn } from "@tanstack/react-start";
import { getChatTtl } from "@/server/privacy";
import { verifiedGuests } from "@/server/studio";
import { hasPublicUpdateDate } from "@/lib/freshness";
import type { TgProfile } from "@/server/crm";
import { fixedWindowLimiter } from "./rate-limit";
import {
  MAX_APP_TEXT,
  OPEN_REFUSAL_TEXT,
  openChatFor,
  peerTitle,
  reportChatToAdmins,
  sendBlockReason,
  sendFromApp,
  shareContacts,
  type OpenRefusal,
} from "@/server/model-chat-delivery";
import { z } from "zod";
import { hasPerm, isAdminUser, resolveUser, requirePerm } from "@/server/telegram-auth";
import { dbAvailable, getProfileById } from "@/server/db";
import { getAccess, canView } from "@/server/club";
import {
  adminChatList,
  appChatList as listAppChats,
  chatMessages,
  chatMessagesAfter,
  markChatRead,
  chatReadId,
  recordChatReport,
  type AppChatRow,
  type ChatStatus,
  chatResponder,
  clientAlias,
  closeChatReports,
  createChatInvite,
  actorSide,
  unlinkChatResponder,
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
import { escapeHtml, notifyAdmins } from "@/server/inquiry";
import {
  claimContactReveal,
  claimRevealAlert,
  revealAlertText,
  type RevealDecision,
} from "@/server/contact-reveals";
import { onStoplist } from "@/server/client-stoplist";
import { getBotStatus } from "@/bot/status";
import { GUEST_CHAT_NOTICE, guestChatLocale } from "@/server/chat-client-notice";
import { chatProblemText, type ChatProblem } from "./chat-text";
import { allowDistributedRateLimit } from "@/server/distributed-rate-limit";

// Server functions for profile contacts and the client ⇄ model chat
// (src/server/model-chat.ts): the guest-facing contacts reveal and the admin
// panel (contacts editor, conversations archive).

const INIT_DATA = z.string().max(16_384);
const ID = z.string().guid();

export type ContactsReveal =
  | { ok: true; contacts: ProfileContacts }
  | { ok: false; reason: "signin" | "club" | "hidden" | "limit" | "slow" };

/**
 * Contacts of a profile for the person looking at it. Shown only when the
 * profile's rule allows it: "club" → members whose access covers the profile's
 * city; admins always. "chat" and "agency" never reveal anything here.
 */
export const revealProfileContacts = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: INIT_DATA.default(""), profileId: ID }).parse(d))
  .handler(async ({ data }): Promise<ContactsReveal> => {
    if (!dbAvailable()) return { ok: false, reason: "hidden" };
    const user = resolveUser(data.initData);
    const [c, prof] = await Promise.all([
      getContacts(data.profileId),
      getProfileById(data.profileId),
    ]);
    if (!c || !prof || prof.status !== "published" || !hasPublicUpdateDate(prof.updated_at))
      return { ok: false, reason: "hidden" };
    const { visibility, ...contacts } = c;
    // Staff see them only with the same right the admin contacts card needs.
    if (user && isAdminUser(user) && hasPerm(user.id, "profiles")) return { ok: true, contacts };
    if (visibility !== "club") return { ok: false, reason: "hidden" };
    if (!user) return { ok: false, reason: "signin" };
    if (await onStoplist(user.id)) return { ok: false, reason: "hidden" };
    const cities = prof.locations?.length
      ? prof.locations.map((l) => l.city_slug)
      : [prof.city_slug];
    const grants = await getAccess(user.id);
    if (!canView(grants, cities)) return { ok: false, reason: "club" };
    const claim: RevealDecision = await claimContactReveal(user.id, prof.id).catch((e) => {
      // The allowance is a guard, not the paywall: a broken table must not
      // hide contacts a member paid for.
      console.error("[contacts] reveal allowance failed:", e);
      return { ok: true } as const;
    });
    // Managers hear once per guest and period about bursts, the daily cap and
    // a week of heavy opening; never blocks the answer.
    void claimRevealAlert(user.id, claim)
      .then((a) =>
        a
          ? notifyAdmins(
              revealAlertText(user, a.kind, a.picture, escapeHtml),
              undefined,
              "profiles",
            )
          : 0,
      )
      .catch((e) => console.error("[contacts] reveal alert failed:", e));
    if (!claim.ok) return { ok: false, reason: claim.reason };
    return { ok: true, contacts };
  });

// ---------- admin ----------

export type AdminContacts = {
  contacts: ProfileContacts | null;
  visibility: ContactVisibility;
  chatEnabled: boolean;
  /** The model's account linked by invite: it answers the chat. */
  chatLinked: number | null;
  /** The account that placed the profile (the model or a partner agency). */
  chatOwner: number | null;
  /** An unused invite link for the model, if one was made. */
  inviteUrl: string | null;
};

const inviteUrl = (bot: string | null, token: string | null): string | null =>
  token && bot ? `https://t.me/${bot}?start=mi_${token}` : null;

export const adminGetContacts = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: INIT_DATA, profileId: ID }).parse(d))
  .handler(async ({ data }): Promise<AdminContacts> => {
    requirePerm(data.initData, "profiles");
    const [c, l, r] = await Promise.all([
      getContacts(data.profileId),
      getListing(data.profileId),
      chatResponder(data.profileId),
    ]);
    const { visibility = "chat", ...contacts } = c ?? {};
    return {
      contacts: c ? (contacts as ProfileContacts) : null,
      visibility: visibility as ContactVisibility,
      chatEnabled: l?.chat_enabled !== false,
      chatLinked: r.linked,
      chatOwner: r.owner,
      inviteUrl: inviteUrl(getBotStatus().username, r.invite),
    };
  });

/** A one-time link that lets the model answer this profile's chat herself. */
export const adminChatInvite = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: INIT_DATA, profileId: ID, unlink: z.boolean().default(false) }).parse(d),
  )
  .handler(async ({ data }): Promise<{ inviteUrl: string | null }> => {
    requirePerm(data.initData, "profiles");
    if (data.unlink) {
      await unlinkChatResponder(data.profileId);
      return { inviteUrl: null };
    }
    const url = inviteUrl(getBotStatus().username, await createChatInvite(data.profileId));
    if (!url) throw new Error("Бот не запущен: ссылку сделать нельзя");
    return { inviteUrl: url };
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
    const admin = requirePerm(data.initData, "profiles");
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
    requirePerm(data.initData, "leads");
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
    requirePerm(data.initData, "leads");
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
    requirePerm(data.initData, "leads");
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
        escapeHtml(
          GUEST_CHAT_NOTICE[await guestChatLocale(chat.client_tg_id)].closed(chat.profile_name),
        ),
      );
      if (chat.recipient_tg_id)
        await botSend(
          chat.recipient_tg_id,
          `Переписка «${clientAlias(chat.id)} · анкета ${escapeHtml(chat.profile_name)}» закрыта модератором.`,
        );
    }
    return { ok: true as const };
  });

// ---------- in-app chat (Mini App and the signed-in website) ----------

/** The signed-in person: Mini App initData, or the website's Login Widget session. */
function appUser(initData: string): TgProfile | null {
  return resolveUser(initData);
}

const appAuth = z.object({ initData: INIT_DATA.default("") });

/** At most 30 app messages a minute per person, on top of the chat's own rules. */
const allowAppSend = fixedWindowLimiter({ windowMs: 60_000, max: 30, maxKeys: 5_000 });

async function allowAppSendDistributed(key: string): Promise<boolean> {
  if (!allowAppSend(key)) return false;
  return allowDistributedRateLimit("model-chat", key, { windowMs: 60_000, max: 30 });
}

export type AppOpenResult =
  | { ok: true; chatId: string }
  | { ok: false; reason: "signin" | "unavailable" | OpenRefusal; message: string };

export const appChatOpen = createServerFn({ method: "POST" })
  .validator((d: unknown) => appAuth.extend({ profileId: ID }).parse(d))
  .handler(async ({ data }): Promise<AppOpenResult> => {
    const u = appUser(data.initData);
    if (!u) return { ok: false, reason: "signin", message: "Войдите через Telegram." };
    if (!dbAvailable())
      return { ok: false, reason: "unavailable", message: "Чат временно недоступен." };
    const name = [u.first_name, u.last_name].filter(Boolean).join(" ");
    const r = await openChatFor({ id: u.id, name }, data.profileId);
    return r.ok
      ? { ok: true, chatId: r.chat.id }
      : { ok: false, reason: r.reason, message: OPEN_REFUSAL_TEXT[r.reason] };
  });

export type AppChatList = { signedIn: boolean; chats: AppChatRow[] };

export const appChatList = createServerFn({ method: "POST" })
  .validator((d: unknown) => appAuth.parse(d))
  .handler(async ({ data }): Promise<AppChatList> => {
    const u = appUser(data.initData);
    if (!u || !dbAvailable()) return { signedIn: !!u, chats: [] };
    return { signedIn: true, chats: await listAppChats(u.id) };
  });

export type AppChatView = {
  id: string;
  profileId: string;
  role: "client" | "model";
  title: string;
  status: ChatStatus;
  contactsShared: boolean;
  /**
   * Client side, once the model shared her contacts in this chat: the current
   * ones, so the app can show them as buttons (null otherwise).
   */
  sharedContacts: ProfileContacts | null;
  /** Model side: contacts are saved and can be shared. */
  canShare: boolean;
  /** Why writing is impossible now (shown above the input), or null. */
  blocker: string | null;
  /** The same reason as a code, for the reader's language; `blockerN` is its count. */
  blockerCode: ChatProblem | null;
  blockerN?: number;
  /** Newest message the other side has opened in the app ("seen" marks). */
  peerReadId: number;
  /** Days the guest's messages live before they disappear (0: kept). */
  ttlDays: number;
  /** Model side: the guest is known to the agency (paid or completed a request). */
  verifiedGuest: boolean;
};

export type AppChatMessage = {
  id: number;
  mine: boolean;
  sender: "client" | "model" | "system";
  text: string;
  media: string | null;
  at: string;
};

export type AppThread =
  | { ok: true; chat: AppChatView; messages: AppChatMessage[] }
  | { ok: false; reason: "signin" | "missing" };

export const appChatThread = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    appAuth.extend({ chatId: ID, after: z.number().int().min(0).default(0) }).parse(d),
  )
  .handler(async ({ data }): Promise<AppThread> => {
    const u = appUser(data.initData);
    if (!u) return { ok: false, reason: "signin" };
    if (!dbAvailable()) return { ok: false, reason: "missing" };
    const chat = await getChat(data.chatId);
    const role = chat ? actorSide(chat, u.id) : null;
    if (!chat || !role) return { ok: false, reason: "missing" };
    const msgs = data.after
      ? await chatMessagesAfter(chat.id, data.after)
      : await chatMessages(chat.id, 200);
    const thread: AppThread = {
      ok: true,
      chat: {
        id: chat.id,
        profileId: chat.profile_id,
        role,
        title: peerTitle(chat, role),
        status: chat.status,
        contactsShared: !!chat.contacts_shared_at,
        sharedContacts:
          role === "client" && chat.contacts_shared_at
            ? await getContacts(chat.profile_id).then((c) =>
                c
                  ? { telegram: c.telegram, phone: c.phone, whatsapp: c.whatsapp, other: c.other }
                  : null,
              )
            : null,
        canShare: role === "model" && !!(await getContacts(chat.profile_id)),
        ...(await sendBlockReason(chat, role).then((b) => ({
          blocker: b ? chatProblemText(b.code, "ru", b.n) : null,
          blockerCode: b?.code ?? null,
          ...(b?.n !== undefined ? { blockerN: b.n } : {}),
        }))),
        peerReadId: await chatReadId(chat.id, role === "client" ? "model" : "client"),
        ttlDays: await getChatTtl(chat.client_tg_id).catch(() => 0),
        verifiedGuest:
          role === "model" &&
          (await verifiedGuests([chat.client_tg_id]).catch(() => new Set<number>())).has(
            chat.client_tg_id,
          ),
      },
      messages: msgs.map((m) => ({
        id: m.id,
        mine: m.sender === role,
        sender: m.sender,
        text: m.text,
        media: m.media,
        at: new Date(m.created_at).toISOString(),
      })),
    };
    // Advance only to a returned message, after the response is assembled.
    // A marker write failure does not make these messages unavailable.
    const last = thread.messages.at(-1);
    if (last) {
      try {
        await markChatRead(chat.id, role, last.id);
      } catch {
        console.warn("[chat] read marker could not be saved");
      }
    }
    return thread;
  });

export type AppSendResult =
  | { ok: true; delivered: boolean }
  /** error: Russian text; code (+ n) for the reader's language. */
  | { ok: false; error: string; code: ChatProblem; n?: number };

const problem = (code: ChatProblem) => ({
  ok: false as const,
  error: chatProblemText(code, "ru"),
  code,
});

export const appChatSend = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    appAuth.extend({ chatId: ID, text: z.string().min(1).max(MAX_APP_TEXT) }).parse(d),
  )
  .handler(async ({ data }): Promise<AppSendResult> => {
    const u = appUser(data.initData);
    if (!u) return problem("signin");
    if (!dbAvailable()) return problem("unavailable");
    if (!(await allowAppSendDistributed(`chat:${u.id}`))) return problem("rate");
    const chat = await getChat(data.chatId);
    const role = chat ? actorSide(chat, u.id) : null;
    if (!chat || !role) return problem("notFound");
    const r = await sendFromApp(chat, role, data.text);
    if (!r.ok) return r;
    // Sending a message is not a read acknowledgement. The thread fetch is
    // refreshed by the app after sending and owns the read marker.
    return { ok: true, delivered: r.delivered };
  });

export type AppActionResult = { ok: boolean; message: string; code: ChatProblem };

export const appChatAction = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    appAuth
      .extend({ chatId: ID, action: z.enum(["share", "block", "unblock", "report"]) })
      .parse(d),
  )
  .handler(async ({ data }): Promise<AppActionResult> => {
    const say = (ok: boolean, code: ChatProblem): AppActionResult => ({
      ok,
      message: chatProblemText(code, "ru"),
      code,
    });
    const u = appUser(data.initData);
    if (!u) return say(false, "signin");
    if (!dbAvailable()) return say(false, "unavailable");
    const chat = await getChat(data.chatId);
    const role = chat ? actorSide(chat, u.id) : null;
    if (!chat || !role) return say(false, "notFound");
    if (data.action === "report") {
      const fresh = await recordChatReport(chat.id, u.id, role);
      if (fresh) await reportChatToAdmins(chat, role);
      return say(true, fresh ? "reported" : "alreadyReported");
    }
    if (role !== "model") return say(false, "notAllowed");
    if (data.action === "share") {
      if (chat.status !== "open") return say(false, "closed");
      const r = await shareContacts(chat);
      return r.ok ? say(true, "contactsSent") : say(false, "noContacts");
    }
    if (chat.status === "closed") return say(false, "closed");
    const block = data.action === "block";
    // A second tap (or a second open tab) changes nothing: no repeated note
    // in the conversation and no second "conversation ended" to the guest.
    if (chat.status === (block ? "blocked" : "open"))
      return say(true, block ? "clientBlocked" : "clientUnblocked");
    await setChatStatus(chat.id, block ? "blocked" : "open");
    await storeChatMessage({
      chatId: chat.id,
      sender: "system",
      text: block ? "Модель заблокировала клиента" : "Модель разблокировала клиента",
    });
    if (block)
      await botSend(
        chat.client_tg_id,
        escapeHtml(
          GUEST_CHAT_NOTICE[await guestChatLocale(chat.client_tg_id)].blocked(chat.profile_name),
        ),
      );
    return say(true, block ? "clientBlocked" : "clientUnblocked");
  });
