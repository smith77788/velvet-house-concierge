import { llmText } from "./llm";
import { recentMessages } from "./crm-plus";
import { redactWithNames } from "./ai-redact";
import { dbAvailable, sql } from "./db";

// Optional AI help for a manager answering a guest: a few suggested replies,
// and translation to and from the guest's language. Everything degrades to
// null/[] when no AI provider is configured (src/server/llm.ts), so the
// manager simply writes the reply themselves. Only services that do not train
// on or keep messages are used (llm.ts, ai-privacy.ts), and the text is masked
// before it leaves: contacts, addresses, hotels, documents (llm.ts) and here
// also the guest's own name.

const LANG_NAME: Record<string, string> = { ru: "русский", en: "English", ar: "العربية" };

/** Normalise a stored locale/language_code to one of the three we support. */
export function guestLanguage(
  locale: string | null,
  languageCode: string | null,
): "ru" | "en" | "ar" {
  const v = (locale || languageCode || "ru").toLowerCase();
  if (v.startsWith("ar")) return "ar";
  if (v.startsWith("en")) return "en";
  return "ru";
}

/**
 * Up to three short reply suggestions for the manager, based on the last
 * messages. Empty when no AI is configured or it did not answer.
 */
export async function suggestReplies(clientId: string): Promise<string[]> {
  const msgs = await recentMessages(clientId, 8);
  if (!msgs.length) return [];
  const names = await guestNames(clientId);
  const transcript = redactWithNames(
    msgs
      .map((m) => `${m.direction === "in" ? "Клиент" : "Менеджер"}: ${m.text || `[${m.media}]`}`)
      .join("\n"),
    names,
  );
  const system =
    "Ты — вежливый менеджер элитного эскорт-агентства. По переписке предложи 2–3 коротких варианта " +
    "ответа клиенту на его языке, по одному предложению каждый. Без цен, без контактов, без ссылок. " +
    'Ответь строго в формате JSON: {"replies": ["...", "..."]}.';
  const out = await llmText(system, transcript);
  if (!out) return [];
  try {
    const start = out.indexOf("{");
    const end = out.lastIndexOf("}");
    if (start < 0 || end < start) return [];
    const parsed = JSON.parse(out.slice(start, end + 1)) as { replies?: unknown };
    if (!Array.isArray(parsed.replies)) return [];
    return parsed.replies
      .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
      .map((r) => r.trim().slice(0, 400))
      .slice(0, 3);
  } catch {
    return [];
  }
}

/** Translate text to a target language. Null when no AI, or target is the source. */
export async function translateText(text: string, to: "ru" | "en" | "ar"): Promise<string | null> {
  const clean = text.trim();
  if (!clean) return null;
  const system =
    `Переведи сообщение на ${LANG_NAME[to]}. Сохрани смысл и вежливый тон. ` +
    "Верни только перевод, без пояснений и кавычек.";
  const out = await llmText(system, redactWithNames(clean.slice(0, 2000)));
  return out ? out.trim() : null;
}

/** The guest's names on their card, masked before a conversation goes to a model. */
async function guestNames(clientId: string): Promise<string[]> {
  if (!dbAvailable()) return [];
  try {
    const [c] = await sql()<
      { first_name: string | null; last_name: string | null; display_name: string | null }[]
    >`SELECT first_name, last_name, display_name FROM clients WHERE id = ${clientId}`;
    return c ? [c.first_name, c.last_name, c.display_name].filter((n): n is string => !!n) : [];
  } catch {
    return [];
  }
}
