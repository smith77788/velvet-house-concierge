import type { Bot } from "grammy";
import {
  INVITE_RE,
  announceReturn,
  declineByToken,
  openInvite,
  openReply,
} from "@/server/base-return";
import { recordBotError } from "./status";

// «Именной ключ»: a person from the agency's base opens their personal link
// (?start=hi_<token>) or taps «Не писать мне» under the bot's message.

const STOPPED = {
  ru: "Хорошо, больше не напишем. Если понадобится, просто напишите сюда.",
  en: "Done, we won’t write again. If you ever need us, just write here.",
} as const;

export function registerBaseReturn(bot: Bot): void {
  bot.command("start", async (ctx, next) => {
    const m = INVITE_RE.exec(String(ctx.match ?? ""));
    if (!m || !ctx.from) return next();
    try {
      const r = await openInvite(m[1], ctx.from);
      const reply = openReply(r, ctx.from.language_code);
      await ctx.reply(reply.text, { parse_mode: "HTML", reply_markup: reply.reply_markup });
      await announceReturn(r, ctx.from);
    } catch (e) {
      console.error("[base-return] open failed:", e);
      recordBotError(e);
      return next();
    }
  });

  bot.callbackQuery(/^hi_stop:([A-Za-z0-9_-]{12,32})$/, async (ctx) => {
    const lang = (ctx.from.language_code ?? "ru").startsWith("ru") ? "ru" : "en";
    await declineByToken(ctx.match[1], ctx.from.id).catch((e) => {
      console.error("[base-return] decline failed:", e);
      recordBotError(e);
    });
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    await ctx.reply(STOPPED[lang]);
  });
}
