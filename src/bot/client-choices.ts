import { InlineKeyboard } from "grammy";
import { dbAvailable, sql } from "@/server/db";

// One-tap answers for the guest under the manager's latest reply while a
// request is open. A cautious guest who has just been told the rate used to
// have to type an answer, and many simply went quiet; now «✅ Подходит»,
// «📅 Другая дата» and «❓ Есть вопрос» are one tap away. Only the latest
// manager message carries them, so the chat does not fill with buttons.
//
// Callback data: "cc:<ok|date|ask>:<client id>".

type Lang = "ru" | "en" | "ar";
export type ClientChoice = "ok" | "date" | "ask";

const T = {
  ru: {
    ok: "✅ Подходит",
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
  ok: "✅ Подходит, подтверждаю",
  date: "📅 Хочу другую дату",
  ask: "❓ Есть вопрос",
};

export function choiceKeyboard(lang: Lang, clientId: string): InlineKeyboard {
  const t = T[lang];
  return new InlineKeyboard()
    .text(t.ok, `cc:ok:${clientId}`)
    .text(t.date, `cc:date:${clientId}`)
    .row()
    .text(t.ask, `cc:ask:${clientId}`);
}

export const CHOICE_RE = /^cc:(ok|date|ask):([0-9a-f-]{36})$/;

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
): Promise<InlineKeyboard | undefined> {
  if (link) return link;
  return (await openRequestOf(clientId)) ? choiceKeyboard(lang, clientId) : undefined;
}

// The guest's chat → the message that carries the choices now.
const lastWithChoices = new Map<number, number>();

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
): Promise<void> {
  const prev = lastWithChoices.get(chatId);
  if (hasChoices && messageId) lastWithChoices.set(chatId, messageId);
  else lastWithChoices.delete(chatId);
  if (lastWithChoices.size > 20_000) lastWithChoices.clear();
  if (prev && prev !== messageId)
    await api
      .editMessageReplyMarkup(chatId, prev, { reply_markup: { inline_keyboard: [] } })
      .catch(() => undefined);
}

/** For tests. */
export function resetChoices(): void {
  lastWithChoices.clear();
}
