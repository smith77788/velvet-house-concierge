import type { Api } from "grammy";
import { logBotMessage } from "./dialogs";
import { noteBotSend } from "./vanish";

// Messages the bot sends a guest (or a model / agency) on its own: payment
// confirmations, gift notices, listing updates. Each one is archived in the
// person's CRM conversation, so a manager sees what they were told.

/** Plain-text copy of an HTML bot message, for the CRM conversation history. */
export function htmlToPlain(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
}

/**
 * A message the bot sends a guest on its own (renewal reminder, access
 * granted, payment confirmed). Archived in the guest's CRM conversation like
 * every other bot message, delivered or not; throws when Telegram refuses it.
 */
export async function sendToGuest(
  api: Api,
  userId: number,
  text: string,
  other?: Parameters<Api["sendMessage"]>[2],
): Promise<void> {
  const plain = other?.parse_mode === "HTML" ? htmlToPlain(text) : text;
  try {
    const sent = await api.sendMessage(userId, text, other);
    noteBotSend("sendMessage", userId, sent);
  } catch (e) {
    await logBotMessage(userId, plain, false);
    throw e;
  }
  await logBotMessage(userId, plain);
}
