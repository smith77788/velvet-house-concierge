import { escapeHtml as esc } from "./inquiry";
import { onStoplist } from "./client-stoplist";
import { chatFlag } from "./listings";
import { webAppUrl } from "./webapp-url";
import { adminIds, adminIdsWith } from "./telegram-auth";
import { getProfileById } from "./db";
import { canView, getAccess } from "./club";
import { contactLines, type ProfileContacts } from "@/lib/contacts";
import { chatProblemText, type ChatProblem } from "@/lib/chat-text";
import { GUEST_CHAT_NOTICE, guestChatLocale, type GuestLang } from "./chat-client-notice";
import {
  MAX_NEW_CHATS_PER_DAY,
  MAX_UNANSWERED,
  chatTarget,
  chatsOf,
  newChatsToday,
  openChat,
  clientAlias,
  getContacts,
  markContactsShared,
  rememberChatRelay,
  storeChatMessage,
  chatMessages,
  responders,
  fallbackResponders,
  TEAM,
  type ChatMessage,
  type ModelChat,
} from "./model-chat";
import { noteBotSend } from "./vanish";
import { quietBody } from "./quiet";

// Delivery rules shared by both ways into the client ⇄ model chat: the bot
// (src/bot/model-chat.ts) and the in-app chat (src/routes/chats.*). Whatever
// side a message is written from, the other side gets it in the bot (where a
// Reply answers it) and sees it in the app's conversation view.

export type Side = "client" | "model";

type Button = { text: string; callback_data?: string; web_app?: { url: string }; url?: string };
export type InlineKb = { inline_keyboard: Button[][] };

/** In-app conversation URL, or "" when the app URL is not configured. */
export function appChatUrl(chatId: string): string {
  const base = webAppUrl();
  return base ? `${base}/chats/${chatId}` : "";
}

/** Buttons under a client's message in the model's bot chat. */
export function modelKeyboard(chatId: string): InlineKb {
  const rows: Button[][] = [
    [
      { text: "↩️ Ответить", callback_data: `mc:act:${chatId}` },
      { text: "📇 Мои контакты", callback_data: `mc:share:${chatId}` },
    ],
    [
      { text: "🚫 Заблокировать", callback_data: `mc:block:${chatId}` },
      { text: "⚠️ Жалоба", callback_data: `mc:rep:${chatId}` },
    ],
  ];
  const app = appChatUrl(chatId);
  if (app) rows.push([{ text: "💬 Открыть чат в приложении", web_app: { url: app } }]);
  return { inline_keyboard: rows };
}

/** Buttons under a model's message in the client's bot chat, in the client's language. */
export function clientKeyboard(
  chat: ModelChat,
  active: boolean,
  lang: GuestLang = "ru",
): InlineKb | undefined {
  const L = GUEST_CHAT_NOTICE[lang];
  const rows: Button[][] = [];
  if (!active)
    rows.push([
      {
        text: L.reply(chat.profile_name).slice(0, 60),
        callback_data: `mc:act:${chat.id}`,
      },
    ]);
  const app = appChatUrl(chat.id);
  if (app) rows.push([{ text: L.openApp, web_app: { url: app } }]);
  return rows.length ? { inline_keyboard: rows } : undefined;
}

/** "Анна" for the client; "Гость A7F3 · анкета Анна" for the model. */
export function peerTitle(chat: ModelChat, forSide: Side): string {
  return forSide === "client"
    ? chat.profile_name
    : `${clientAlias(chat.id)} · анкета ${chat.profile_name}`;
}

/** Header line for the agency team when the model herself was not reachable. */
export const FALLBACK_NOTE =
  "\n<i>⚠️ Модель не получила это сообщение в боте (не запускала его или заблокировала). " +
  "Ответьте за неё Reply на это сообщение: клиент получит ответ от имени анкеты.</i>";

/** Header line for an admin who wrote to an agency profile from their own account. */
export const SELF_NOTE =
  "\n<i>Вы написали в анкету агентства со своего аккаунта, поэтому сообщение пришло вам. " +
  "Ответьте Reply: ответ придёт вам как клиенту. Другие менеджеры с доступом к заявкам получают такие сообщения сами.</i>";

/** The header of a relayed message, as the receiving side sees it. */
export function relayHeader(chat: ModelChat, from: Side, to?: number): string {
  const firstForModel = from === "client" && !chat.last_model_at && chat.unanswered === 0;
  if (from === "client" && to !== undefined && to === chat.client_tg_id)
    return `💬 <b>${esc(peerTitle(chat, "model"))}</b>${SELF_NOTE}`;
  return (
    `💬 <b>${esc(peerTitle(chat, from === "client" ? "model" : "client"))}</b>` +
    (firstForModel
      ? "\n<i>Новый клиент из каталога. Ответьте Reply на это сообщение или кнопкой «Ответить». " +
        "Клиент не видит ваш Telegram.</i>"
      : "") +
    (firstForModel && chat.recipient_tg_id === TEAM
      ? "\n<i>Анкета агентства: сообщение получили все админы, ответить может любой.</i>"
      : "")
  );
}

/** Why this side cannot write now (as a code for the app's language), or null. */
export async function sendBlockReason(
  chat: ModelChat,
  side: Side,
): Promise<{ code: ChatProblem; n?: number } | null> {
  if (chat.status === "blocked") return { code: side === "client" ? "blocked" : "blockedByMe" };
  if (chat.status !== "open") return { code: "closed" };
  if (side === "client") {
    const t = await chatTarget(chat.profile_id);
    if (!t.ok) return { code: "off" };
    if (chat.unanswered >= MAX_UNANSWERED) return { code: "unanswered", n: chat.unanswered };
  }
  return null;
}

/** Why this side cannot write now, or null (Russian, as the bot and admins read it). */
export async function sendBlocker(chat: ModelChat, side: Side): Promise<string | null> {
  const r = await sendBlockReason(chat, side);
  return r ? chatProblemText(r.code, "ru", r.n) : null;
}

/** One Bot API call; returns the sent message id or null. */
export async function tgCall(
  method: string,
  body: Record<string, unknown>,
): Promise<{ message_id: number } | null> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(quietBody(method, body)),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as {
      result?: { message_id?: number };
    } | null;
    noteBotSend(method, body.chat_id, json?.result);
    const id = json?.result?.message_id;
    return typeof id === "number" ? { message_id: id } : { message_id: 0 };
  } catch {
    // Transport error text may include the token-bearing URL or request body.
    console.warn("[model-chat] Telegram Bot API transport failed");
    return null;
  }
}

export const MAX_APP_TEXT = 2000;

/**
 * A text written in the app: checked like a bot message, archived, and sent
 * to the other side's bot chat (a Reply there lands back in this chat).
 */
export async function sendFromApp(
  chat: ModelChat,
  side: Side,
  text: string,
): Promise<
  { ok: true; delivered: boolean } | { ok: false; error: string; code: ChatProblem; n?: number }
> {
  const t = text.trim().slice(0, MAX_APP_TEXT);
  if (!t) return { ok: false, error: chatProblemText("empty", "ru"), code: "empty" };
  const blocked = await sendBlockReason(chat, side);
  if (blocked)
    return { ok: false, error: chatProblemText(blocked.code, "ru", blocked.n), ...blocked };
  let delivered = false;
  const keyboard =
    side === "client"
      ? modelKeyboard(chat.id)
      : clientKeyboard(chat, false, await guestChatLocale(chat.client_tg_id));
  const sendTo = async (to: number, header: string) => {
    const sent = await tgCall("sendMessage", {
      chat_id: to,
      text: `${header}\n\n${esc(t)}`,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: keyboard,
    });
    if (!sent?.message_id) return "not-confirmed";
    // A Reply to it speaks for the other side of the conversation. Failure to
    // save that link does not undo Telegram's acceptance or justify a resend.
    try {
      await rememberChatRelay(to, sent.message_id, chat.id, side === "client" ? "model" : "client");
    } catch {
      console.warn("[model-chat] Telegram accepted the app message; Reply link was not saved");
      return "accepted-without-reply-link";
    }
    return "accepted";
  };
  const sendMany = async (targets: number[], note = "") => {
    for (const to of targets) {
      const outcome = await sendTo(to, relayHeader(chat, side, to) + note);
      if (outcome !== "not-confirmed") delivered = true;
      // Do not expose more recipients to an absent Reply link during a DB failure.
      if (outcome === "accepted-without-reply-link") break;
    }
  };
  await sendMany(side === "client" ? responders(chat) : [chat.client_tg_id]);
  // The model could not be reached: the agency answers for her.
  if (!delivered && side === "client" && chat.recipient_tg_id !== TEAM) {
    await sendMany(fallbackResponders(chat), FALLBACK_NOTE);
  }
  await storeChatMessage({
    chatId: chat.id,
    sender: side,
    text: t,
    // The other side still sees it in the app even if the bot could not reach them.
    delivered: true,
    flagged: chatFlag(t),
  });
  return { ok: true, delivered };
}

/** The model's contacts as a system message in the conversation (+ the bot). */
export async function shareContacts(
  chat: ModelChat,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (chat.status !== "open") return { ok: false, error: "Эта переписка закрыта." };
  const saved = await getContacts(chat.profile_id);
  if (!saved)
    return { ok: false, error: "Контакты не указаны. Добавьте их в боте: /my → «Контакты»." };
  const { visibility: _v, ...c } = saved;
  void _v;
  const lines = contactLines(c as ProfileContacts);
  const buttons: Button[][] = [];
  if (c.telegram) buttons.push([{ text: `@${c.telegram}`, url: `https://t.me/${c.telegram}` }]);
  if (c.whatsapp)
    buttons.push([{ text: `WhatsApp ${c.whatsapp}`, url: `https://wa.me/${c.whatsapp.slice(1)}` }]);
  const L = GUEST_CHAT_NOTICE[await guestChatLocale(chat.client_tg_id)];
  await tgCall("sendMessage", {
    chat_id: chat.client_tg_id,
    text: [esc(L.contacts(chat.profile_name)), ...lines.map(esc)].join("\n"),
    parse_mode: "HTML",
    ...(buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {}),
  });
  await markContactsShared(chat.id);
  await storeChatMessage({
    chatId: chat.id,
    sender: "system",
    text: ["Модель поделилась контактами:", ...lines].join("\n"),
  });
  return { ok: true };
}

export type OpenRefusal = "missing" | "off" | "own" | "blocked" | "closed" | "limit";

export const OPEN_REFUSAL_TEXT: Record<OpenRefusal, string> = {
  missing: chatProblemText("missing", "ru"),
  off: chatProblemText("off", "ru"),
  own: chatProblemText("own", "ru"),
  blocked: chatProblemText("blocked", "ru"),
  closed: chatProblemText("closed", "ru"),
  limit: chatProblemText("limit", "ru"),
};

async function mayReachProfile(clientId: number, profileId: string): Promise<boolean> {
  const profile = await getProfileById(profileId);
  if (!profile?.private || adminIds().includes(clientId)) return true;
  const locations = profile.locations?.map((l) => l.city_slug).filter(Boolean);
  const cities = [...new Set(locations?.length ? locations : [profile.city_slug])];
  return canView(await getAccess(clientId), cities);
}

/** The client's conversation about a profile (existing or new), or why not. */
export async function openChatFor(
  client: { id: number; name: string },
  profileId: string,
): Promise<{ ok: true; chat: ModelChat } | { ok: false; reason: OpenRefusal }> {
  const t = await chatTarget(profileId);
  if (!t.ok) return { ok: false, reason: t.reason };
  if (t.target.recipient === client.id) return { ok: false, reason: "own" };
  // The agency stopped working with this client: models aren't exposed to them.
  if (await onStoplist(client.id)) return { ok: false, reason: "off" };
  const existing = (await chatsOf(client.id, 100)).find(
    (c) => c.profile_id === profileId && c.client_tg_id === client.id,
  );
  if (existing?.status === "blocked") return { ok: false, reason: "blocked" };
  if (existing?.status === "closed") return { ok: false, reason: "closed" };
  // A private profile is for club members only, as when viewing it: a bare id
  // or an old link must not start a chat with it. A conversation already
  // going on stays reachable; staff are exempt.
  if (!existing && !(await mayReachProfile(client.id, profileId)))
    return { ok: false, reason: "missing" };
  if (!existing && (await newChatsToday(client.id)) >= MAX_NEW_CHATS_PER_DAY)
    return { ok: false, reason: "limit" };
  const { chat } = await openChat(t.target, client);
  return { ok: true, chat };
}

/** A transcript as HTML lines, from the point of view of one side. */
export function historyLines(msgs: ChatMessage[], chat: ModelChat, forSide: Side): string[] {
  return msgs.map((m) => {
    const who =
      m.sender === "system"
        ? "ℹ️"
        : m.sender === forSide
          ? "Вы"
          : forSide === "client"
            ? esc(chat.profile_name)
            : clientAlias(chat.id);
    const body = m.text || `[${m.media ?? "сообщение"}]`;
    return `<b>${who}:</b> ${esc(body.slice(0, 300))}`;
  });
}

/**
 * The newest whole lines that fit in `max` characters. Cutting the joined HTML
 * at a character count can split a tag or an entity, and Telegram then rejects
 * the whole message.
 */
export function lastLinesWithin(lines: string[], max: number): string {
  const kept: string[] = [];
  let size = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const extra = lines[i].length + (kept.length ? 1 : 0);
    if (size + extra > max) break;
    kept.unshift(lines[i]);
    size += extra;
  }
  return kept.join("\n");
}

/** Complaint card for every admin: the last messages and decision buttons. */
export async function reportChatToAdmins(chat: ModelChat, side: Side): Promise<void> {
  const msgs = await chatMessages(chat.id, 15);
  const body = lastLinesWithin(historyLines(msgs, chat, "model"), 3000);
  const text = [
    `⚠️ <b>Жалоба на переписку</b> от ${side === "client" ? "клиента" : "владельца анкеты"}`,
    `Анкета: <b>${esc(chat.profile_name)}</b> · отвечает ${
      chat.recipient_tg_id === TEAM ? "агентство" : `<code>${chat.recipient_tg_id}</code>`
    }`,
    `Клиент: ${esc(chat.client_name || "без имени")} (${clientAlias(chat.id)}) <code>${chat.client_tg_id}</code>`,
    "",
    body || "Сообщений нет.",
  ].join("\n");
  const rows: Button[][] = [
    [
      { text: "🚫 Закрыть переписку", callback_data: `mc:aclose:${chat.id}` },
      { text: "✓ Нарушений нет", callback_data: `mc:aok:${chat.id}` },
    ],
  ];
  const base = webAppUrl();
  if (base)
    rows.push([{ text: "Все переписки в админке", web_app: { url: `${base}/admin?tab=chats` } }]);
  for (const id of adminIdsWith("leads")) {
    await tgCall("sendMessage", {
      chat_id: id,
      text,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: rows },
    });
  }
}
