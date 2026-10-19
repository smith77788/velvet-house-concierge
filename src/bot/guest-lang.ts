import { sql } from "@/server/db";
import { guestLocale } from "@/server/inquiry";

/**
 * The language of a message the bot sends a guest on its own (a reminder, a
 * "your gift was opened"), when there is no update from them to read it from:
 * the one the CRM knows them by (set language, else their Telegram's), Russian
 * when unknown or when the base can't be read.
 */
export async function storedGuestLang(tgUserId: number): Promise<"ru" | "en" | "ar"> {
  try {
    const [row] = await sql()<{ locale: string | null }[]>`
      SELECT COALESCE(locale, language_code) AS locale FROM clients WHERE tg_user_id = ${tgUserId}`;
    return guestLocale(row?.locale);
  } catch {
    return "ru";
  }
}
