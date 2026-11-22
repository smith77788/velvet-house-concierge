import { InlineKeyboard, type Context } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import { BRAND } from "@/lib/site";
import { keepMessage } from "./screen";

// One obvious way into the Mini App. Many guests started the bot and never
// opened the app: the way in was one grey button among eight, and the big
// persistent button under the message field opens the bot's menu instead.
// Now the app button is coloured (Bot API button style) and says what it
// opens, and every guest gets one quiet pinned card at the top of the chat
// whose button opens the catalogue from anywhere in the conversation.

type Lang = "ru" | "en" | "ar";

/** The label of the main way into the app: what opens, not the brand name. */
export const APP_BUTTON: Record<Lang, string> = {
  ru: "✦ Смотреть анкеты",
  en: "✦ View profiles",
  ar: "✦ عرض الملفات",
};

const CARD = {
  ru: {
    caption: (brand: string) =>
      `<b>${brand}</b> · закрытый каталог\n\n` +
      "Проверенные анкеты, свободные даты и запрос стоимости — в приложении внутри Telegram. " +
      "Без регистрации и лишних глаз.\n\n" +
      "<i>Кнопка закреплена вверху чата. 18+</i>",
    open: "✦ Открыть каталог",
  },
  en: {
    caption: (brand: string) =>
      `<b>${brand}</b> · private catalogue\n\n` +
      "Verified profiles, free dates and rate requests — in the app right inside Telegram. " +
      "No sign-up, no prying eyes.\n\n" +
      "<i>This button stays pinned at the top of the chat. 18+</i>",
    open: "✦ Open the catalogue",
  },
  ar: {
    caption: (brand: string) =>
      `<b>${brand}</b> · كتالوج خاص\n\n` +
      "ملفات موثّقة ومواعيد متاحة وطلب الأسعار — في التطبيق داخل Telegram مباشرة. " +
      "بلا تسجيل ولا أعين فضولية.\n\n" +
      "<i>الزر مثبّت أعلى المحادثة. 18+</i>",
    open: "✦ افتح الكتالوج",
  },
} satisfies Record<Lang, unknown>;

/** A Mini App button that stands out from the plain ones (blue in Telegram). */
export function primaryWebAppButton(text: string, url: string): InlineKeyboardButton {
  return { text, web_app: { url }, style: "primary" } as InlineKeyboardButton;
}

/** Append a coloured Mini App button as its own row. */
export function addPrimaryWebApp(kb: InlineKeyboard, text: string, url: string): InlineKeyboard {
  if (kb.inline_keyboard.at(-1)?.length) kb.row();
  return kb.add(primaryWebAppButton(text, url)).row();
}

export function appCardCaption(lang: Lang): string {
  return CARD[lang].caption(BRAND.name);
}

export function appCardKeyboard(lang: Lang, webAppUrl: string): InlineKeyboard {
  return addPrimaryWebApp(new InlineKeyboard(), CARD[lang].open, webAppUrl);
}

/** The brand picture served by the site itself. */
export function appCardPhoto(webAppUrl: string): string | null {
  try {
    return new URL("/brand/trump-curves-og.jpg", webAppUrl).toString();
  } catch {
    return null;
  }
}

// Chats already checked in this process: no getChat on every /start.
const checked = new Set<number>();

/** For tests. */
export function resetPinnedAppCards(): void {
  checked.clear();
}

/**
 * Send and quietly pin the app card once per chat. A chat that already has a
 * pinned message (ours or the guest's own) is left as it is. Best effort: a
 * failure never stands between the guest and the greeting.
 */
export async function ensurePinnedAppCard(
  ctx: Context,
  lang: Lang,
  webAppUrl: string,
): Promise<boolean> {
  const chatId = ctx.chat?.id;
  if (!chatId || ctx.chat?.type !== "private" || !webAppUrl.startsWith("https://")) return false;
  if (checked.has(chatId)) return false;
  checked.add(chatId);
  if (checked.size > 50_000) checked.clear();
  try {
    const chat = (await ctx.api.getChat(chatId)) as { pinned_message?: unknown };
    if (chat.pinned_message) return false;
    const other = keepMessage({
      parse_mode: "HTML" as const,
      reply_markup: appCardKeyboard(lang, webAppUrl),
    });
    const photo = appCardPhoto(webAppUrl);
    const sent = photo
      ? await ctx.api
          .sendPhoto(chatId, photo, { caption: appCardCaption(lang), ...other })
          .catch(() => ctx.api.sendMessage(chatId, appCardCaption(lang), other))
      : await ctx.api.sendMessage(chatId, appCardCaption(lang), other);
    await ctx.api.pinChatMessage(chatId, sent.message_id, { disable_notification: true });
    return true;
  } catch (e) {
    console.warn("[bot] pinned app card failed:", (e as Error).message);
    return false;
  }
}
