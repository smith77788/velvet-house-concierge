import type { Bot, Context } from "grammy";
import { isBannedId } from "@/server/telegram-auth";

// The bot's door for fully blocked guests (src/server/client-ban.ts). Placed
// before every other handler: a blocked person's commands, buttons, payments,
// inline queries and messages reach nothing. They hear one short neutral line
// at most once in a while, so they know it is not a broken bot and stop
// trying, and nothing about why.

const NOTICE: Record<"ru" | "en" | "ar", string> = {
  ru: "Доступ к сервису для вас закрыт.",
  en: "Access to the service is closed for you.",
  ar: "تم إغلاق الوصول إلى الخدمة بالنسبة لك.",
};

const NOTICE_EVERY_MS = 6 * 60 * 60 * 1000;
const lastNotice = new Map<number, number>();

function localeOf(ctx: Context): "ru" | "en" | "ar" {
  const code = String(ctx.from?.language_code ?? "ru").toLowerCase();
  return code.startsWith("ru") ? "ru" : code.startsWith("ar") ? "ar" : "en";
}

/** Whether to send the notice to this person now (and remember that we did). */
export function shouldNotify(userId: number, now = Date.now()): boolean {
  const last = lastNotice.get(userId);
  if (last !== undefined && now - last < NOTICE_EVERY_MS) return false;
  lastNotice.set(userId, now);
  if (lastNotice.size > 5_000) lastNotice.delete(lastNotice.keys().next().value!);
  return true;
}

export function registerBanGate(bot: Bot, opts: { isAdmin: (id?: number) => boolean }): void {
  bot.use(async (ctx, next) => {
    const id = ctx.from?.id;
    if (!id || opts.isAdmin(id) || !isBannedId(id)) return next();
    const text = NOTICE[localeOf(ctx)];
    try {
      if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery({ text, show_alert: false });
      } else if (ctx.preCheckoutQuery) {
        await ctx.answerPreCheckoutQuery(false, { error_message: text });
      } else if (ctx.inlineQuery) {
        await ctx.answerInlineQuery([], { cache_time: 300, is_personal: true });
      } else if (ctx.chatJoinRequest) {
        await ctx.declineChatJoinRequest(id);
      } else if (ctx.message && ctx.chat?.type === "private" && shouldNotify(id)) {
        await ctx.reply(text, { reply_markup: { remove_keyboard: true } });
      }
    } catch (e) {
      console.warn("[ban] gate reply failed:", (e as Error).message);
    }
    // Nothing else runs for a blocked guest.
  });
}
