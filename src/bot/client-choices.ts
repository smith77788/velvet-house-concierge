import { InlineKeyboard } from "grammy";
import { dbAvailable, sql } from "@/server/db";

// Neutral navigation under a human operator's message. A free-text answer
// is not a verified offer: these buttons never record agreement or a booking.
// Legacy cc:ok callbacks are explicitly retired by the handler.

type Lang = "ru" | "en" | "ar";
export type ClientChoice = "ok" | "details" | "date" | "ask";

const T = {
  ru: {
    ok: "✅ Подходит",
    details: "💬 Уточнить детали",
    stale: "Кнопка устарела. Напишите менеджеру напрямую.",
    detailsPrompt: "Напишите, какие детали хотите уточнить — менеджер ответит здесь.",
    date: "📅 Другая дата",
    ask: "❓ Есть вопрос",
    okSent: "✦ Отлично, передал менеджеру. Он подтвердит детали здесь, в этом чате.",
    datePrompt: "Напишите удобную дату и время — менеджер проверит, свободна ли модель.",
    askPrompt: "Напишите ваш вопрос — менеджер ответит здесь, конфиденциально.",
    datePlaceholder: "Например: суббота, после 20:00",
    askPlaceholder: "Ваш вопрос",
    notYours: "Эта кнопка не для вас.",
  },
  en: {
    ok: "✅ Works for me",
    details: "💬 Discuss details",
    stale: "This button has expired. Write to the manager directly.",
    detailsPrompt: "Tell us which details you want to clarify — the manager will reply here.",
    date: "📅 Another date",
    ask: "❓ I have a question",
    okSent:
      "✦ Great, I've passed it to the manager. They'll confirm the details here, in this chat.",
    datePrompt: "Write a convenient date and time — the manager will check availability.",
    askPrompt: "Write your question — the manager will reply here, confidentially.",
    datePlaceholder: "E.g. Saturday, after 8 pm",
    askPlaceholder: "Your question",
    notYours: "This button is not for you.",
  },
  ar: {
    ok: "✅ مناسب",
    details: "💬 ناقش التفاصيل",
    stale: "انتهت صلاحية الزر. اكتب إلى المدير مباشرة.",
    detailsPrompt: "اكتب التفاصيل التي تريد توضيحها وسيجيبك المدير هنا.",
    date: "📅 موعد آخر",
    ask: "❓ لدي سؤال",
    okSent: "✦ ممتاز، أبلغت المدير. سيؤكد التفاصيل هنا في هذه المحادثة.",
    datePrompt: "اكتب الموعد والوقت المناسبين، وسيتحقق المدير من التوفر.",
    askPrompt: "اكتب سؤالك، وسيرد المدير هنا بسرية.",
    datePlaceholder: "مثلًا: السبت بعد الثامنة مساءً",
    askPlaceholder: "سؤالك",
    notYours: "هذا الزر ليس لك.",
  },
} satisfies Record<Lang, Record<string, string>>;

export function choiceText(lang: Lang, key: keyof (typeof T)["ru"]): string {
  return T[lang][key];
}

/** What the managers see in the conversation when the guest taps. */
export const CHOICE_FOR_MANAGER: Record<ClientChoice, string> = {
  ok: "✅ Подходит, подтверждаю", // historical analytics only
  details: "💬 Хочу уточнить детали",
  date: "📅 Хочу другую дату",
  ask: "❓ Есть вопрос",
};

export function choiceKeyboard(
  lang: Lang,
  clientId: string,
  hasOpenRequest = true,
): InlineKeyboard {
  const t = T[lang];
  const kb = new InlineKeyboard();
  if (hasOpenRequest)
    kb.text(t.details, `cc:details:${clientId}`).text(t.date, `cc:date:${clientId}`).row();
  return kb.text(t.ask, `cc:ask:${clientId}`);
}

// Keep matching old buttons so they fail closed rather than falling through.
export const CHOICE_RE = /^cc:(ok|details|date|ask):([0-9a-f-]{36})$/;

/** Telegram's callback data alone does not identify the actual displayed button.
 * Accept a receipt only when the accessible original bot message carries that exact button. */
export function choiceReceipt(
  message: unknown,
  data: unknown,
  botId: number,
  guestId: number,
): { messageId: number; label: string; excerpt: string | null } | null {
  if (!message || typeof message !== "object" || typeof data !== "string" || !CHOICE_RE.test(data))
    return null;
  const m = message as {
    message_id?: number;
    date?: number;
    from?: { id?: number };
    chat?: { id?: number; type?: string };
    text?: string;
    caption?: string;
    reply_markup?: { inline_keyboard?: Array<Array<{ callback_data?: string; text?: string }>> };
  };
  if (
    !Number.isSafeInteger(m.message_id) ||
    !m.message_id ||
    m.message_id < 1 ||
    !m.date ||
    m.from?.id !== botId ||
    m.chat?.id !== guestId ||
    m.chat.type !== "private"
  )
    return null;
  const rows = m.reply_markup?.inline_keyboard;
  if (!Array.isArray(rows) || rows.some((row) => !Array.isArray(row))) return null;
  const matches = rows.flat().filter((button) => button?.callback_data === data);
  if (matches.length !== 1 || typeof matches[0].text !== "string" || !matches[0].text.trim())
    return null;
  const text = typeof m.text === "string" ? m.text : typeof m.caption === "string" ? m.caption : "";
  const excerpt = text.length > 240 ? text.slice(0, 240) + "…" : text;
  return { messageId: m.message_id, label: matches[0].text, excerpt: excerpt || null };
}

// One process-level admission per original message, even if two callbacks
// arrive before Telegram has removed the keyboard. The edit is the additional
// best-effort fence across workers/restarts; there is no durable delivery claim.
const claimedChoices = new Set<string>();
export function claimChoiceReceipt(botId: number, guestId: number, messageId: number): boolean {
  const key = `${botId}:${guestId}:${messageId}`;
  if (claimedChoices.has(key)) return false;
  if (claimedChoices.size >= 20_000) {
    const oldest = claimedChoices.values().next().value;
    if (oldest !== undefined) claimedChoices.delete(oldest);
  }
  claimedChoices.add(key);
  return true;
}

/** The client's latest open request, if any: "Анна · moscow · 2026-11-24". */
export async function openRequestOf(
  clientId: string,
): Promise<{ id: string; about: string } | null> {
  if (!dbAvailable()) return null;
  try {
    const [r] = await sql()<
      { id: string; profile_name: string | null; city: string | null; date: string | null }[]
    >`
      SELECT id, profile_name, city, date FROM leads
      WHERE client_id = ${clientId} AND status IN ('new', 'in_progress')
      ORDER BY created_at DESC LIMIT 1`;
    if (!r) return null;
    const about = [r.profile_name, r.city, r.date].filter((x) => x && String(x).trim()).join(" · ");
    return { id: r.id, about };
  } catch {
    return null;
  }
}

/** The guest's latest open request, by their Telegram id, for the bot menu. */
export async function openRequestForTg(
  tgUserId: number,
): Promise<{ about: string; inProgress: boolean } | null> {
  if (!dbAvailable()) return null;
  try {
    const [r] = await sql()<{ profile_name: string | null; city: string | null; status: string }[]>`
      SELECT profile_name, city, status FROM leads
      WHERE tg_user_id = ${tgUserId} AND status IN ('new', 'in_progress')
      ORDER BY created_at DESC LIMIT 1`;
    if (!r) return null;
    return {
      about: [r.profile_name, r.city].filter((x) => x && String(x).trim()).join(" · "),
      inProgress: r.status === "in_progress",
    };
  } catch {
    return null;
  }
}

/**
 * The keyboard for a manager's message to the guest: a link button when the
 * message carries a link to the app (it wins), else the choices while a
 * request is open, else nothing.
 */
export async function replyKeyboardFor(
  clientId: string,
  lang: Lang,
  link: InlineKeyboard | undefined,
  operatorText?: string,
): Promise<InlineKeyboard | undefined> {
  if (link) return link;
  const open = await openRequestOf(clientId);
  if (open) return choiceKeyboard(lang, clientId);
  // An operator can answer a client before a lead exists; a question is
  // always safe. Date navigation requires an actual open request.
  return operatorText !== undefined ? choiceKeyboard(lang, clientId, false) : undefined;
}

// The guest's chat → the message that carries the choices now.
const lastWithChoices = new Map<string, number>();

/**
 * Remember the message that now carries the choices and take them off the
 * previous one. Best effort.
 */
export async function moveChoices(
  api: {
    editMessageReplyMarkup(chatId: number, messageId: number, other: object): Promise<unknown>;
  },
  chatId: number,
  messageId: number | null,
  hasChoices: boolean,
  botId = 0,
): Promise<void> {
  const key = `${botId}:${chatId}`;
  const prev = lastWithChoices.get(key);
  if (hasChoices && messageId) lastWithChoices.set(key, messageId);
  else lastWithChoices.delete(key);
  if (lastWithChoices.size > 20_000) lastWithChoices.clear();
  if (prev && prev !== messageId)
    await api
      .editMessageReplyMarkup(chatId, prev, { reply_markup: { inline_keyboard: [] } })
      .catch(() => undefined);
}

/** For tests. */
export function resetChoices(): void {
  lastWithChoices.clear();
  claimedChoices.clear();
}
