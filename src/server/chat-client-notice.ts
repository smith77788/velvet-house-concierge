import { dbAvailable, sql } from "./db";
import { guestLocale } from "./inquiry";

// What the guest is told in the bot about their chat with a model when the
// message is not an answer to something they did themselves (the model blocked
// them or shared contacts, a moderator closed the chat, the buttons under a
// relayed answer). The guest's language comes from their client card: the
// request locale they chose, else their Telegram language. The model's and
// the managers' side stays in Russian.

export type GuestLang = "ru" | "en" | "ar";

/** The guest's language for bot messages they did not trigger themselves. */
export async function guestChatLocale(tgUserId: number): Promise<GuestLang> {
  try {
    if (!dbAvailable()) return "ru";
    const [row] = await sql()<{ locale: string | null }[]>`
      SELECT COALESCE(NULLIF(locale, ''), language_code) AS locale
      FROM clients WHERE tg_user_id = ${tgUserId} LIMIT 1`;
    return guestLocale(row?.locale);
  } catch {
    // No client card yet (or the CRM table is missing): Russian, as before.
    return "ru";
  }
}

/** Plain-text (no HTML) notices for the guest; `name` is the profile's name. */
export const GUEST_CHAT_NOTICE: Record<
  GuestLang,
  {
    blocked: (name: string) => string;
    closed: (name: string) => string;
    contacts: (name: string) => string;
    reply: (name: string) => string;
    openApp: string;
  }
> = {
  ru: {
    blocked: (name) =>
      `Модель ${name} завершила переписку. Консьерж по-прежнему на связи: просто напишите в бот.`,
    closed: (name) => `Переписка с ${name} закрыта модератором.`,
    contacts: (name) => `📇 ${name} поделилась контактами:`,
    reply: (name) => `↩️ Ответить: ${name}`,
    openApp: "💬 Открыть чат в приложении",
  },
  en: {
    blocked: (name) =>
      `${name} has ended the conversation. The concierge is still here for you: just write to the bot.`,
    closed: (name) => `Your conversation with ${name} was closed by a moderator.`,
    contacts: (name) => `📇 ${name} shared her contacts:`,
    reply: (name) => `↩️ Reply: ${name}`,
    openApp: "💬 Open the chat in the app",
  },
  ar: {
    blocked: (name) => `أنهت ${name} المحادثة. الكونسيرج ما زال في خدمتك: اكتب إلى البوت فحسب.`,
    closed: (name) => `أغلق المشرف محادثتك مع ${name}.`,
    contacts: (name) => `📇 شاركت ${name} جهات الاتصال:`,
    reply: (name) => `↩️ رد: ${name}`,
    openApp: "💬 افتح المحادثة في التطبيق",
  },
};
