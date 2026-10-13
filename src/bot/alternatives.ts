import type { Bot } from "grammy";
import { dbAvailable } from "@/server/db";
import { OFFER_CALLBACK, offerAlternatives, type OfferResult } from "@/server/alternatives";
import { recordBotError } from "./status";

// "Offer the guest a replacement" under a request for a booked model: one tap
// sends the guest the free profiles in their city (see src/server/alternatives.ts).

const ANSWER: Record<OfferResult, string> = {
  sent: "Гостю отправлены свободные анкеты.",
  already: "Замену этому гостю уже предлагали.",
  no_guest: "Гостю нельзя написать в бот: свяжитесь с ним напрямую.",
  none: "Свободных анкет на эту дату больше нет.",
  failed: "Гость не получил сообщение (возможно, остановил бот).",
};

export function registerAlternatives(bot: Bot, opts: { isAdmin: (id?: number) => boolean }): void {
  bot.callbackQuery(new RegExp(`^${OFFER_CALLBACK}:([0-9a-f-]{36})$`), async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) {
      await ctx.answerCallbackQuery({ text: "Недостаточно прав." });
      return;
    }
    if (!dbAvailable()) {
      await ctx.answerCallbackQuery({ text: "БД не подключена." });
      return;
    }
    try {
      const result = await offerAlternatives(ctx.match![1]);
      await ctx.answerCallbackQuery({ text: ANSWER[result], show_alert: result !== "sent" });
    } catch (e) {
      recordBotError(e);
      await ctx.answerCallbackQuery({ text: "Не получилось, попробуйте позже." });
    }
  });
}
