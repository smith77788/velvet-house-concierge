import type { Bot, Context } from "grammy";
import { hasPerm } from "@/server/telegram-auth";
import { dbAvailable, getLeadById } from "@/server/db";
import {
  findByPrompt,
  getReviewById,
  moderationCard,
  moderationKeyboard,
  notifyModerators,
  reviewText,
  saveRating,
  saveReviewText,
  setPromptMessage,
  setReviewStatus,
  ANONYMOUS_AUTHOR,
  stars,
  type ReviewStatus,
} from "@/server/reviews";

// Guest side: rating buttons under the invitation and an optional text sent as
// a reply to our prompt. Admin side: publish / reject buttons on the card.

const UUID = "[0-9a-f-]{36}";

export function registerReviews(bot: Bot, opts: { isAdmin: (id?: number) => boolean }) {
  bot.callbackQuery(new RegExp(`^rv:([0-5]):(${UUID})$`), async (ctx) => {
    const [, n, leadId] = ctx.match as RegExpMatchArray;
    const lead = dbAvailable() ? await getLeadById(leadId) : null;
    // Only the guest who sent the request can rate it.
    if (!lead || !ctx.from || Number(lead.tg_user_id) !== ctx.from.id) {
      return ctx.answerCallbackQuery();
    }
    const rating = Number(n);
    if (rating === 0) {
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(reviewText("skipped", lead.locale)).catch(() => {});
      return;
    }
    // Anonymous on purpose: the guest's Telegram name is never stored.
    const review = await saveRating(lead, rating, ANONYMOUS_AUTHOR);
    await ctx.answerCallbackQuery({ text: stars(rating) });
    await ctx
      .editMessageText(`${reviewText("invite", lead.locale)}\n\n${stars(rating)}`)
      .catch(() => {});
    const prompt = await ctx.reply(reviewText("askText", lead.locale), {
      reply_markup: { force_reply: true, input_field_placeholder: "…" },
    });
    await setPromptMessage(review.id, prompt.message_id);
    await notifyModerators(review);
  });

  // The guest's words, sent as a reply to the prompt above.
  bot.on("message:text", async (ctx, next) => {
    const replyTo = ctx.message.reply_to_message?.message_id;
    if (!replyTo || !ctx.from || !dbAvailable()) return next();
    const review = await findByPrompt(ctx.from.id, replyTo).catch(() => null);
    if (!review) return next();
    const updated = await saveReviewText(review.id, ctx.message.text);
    await ctx.reply(reviewText("thanks", review.locale));
    if (updated?.text) await notifyModerators(updated);
  });

  bot.callbackQuery(new RegExp(`^rvm:([ar]):(${UUID})$`), async (ctx: Context) => {
    if (!opts.isAdmin(ctx.from?.id) || !hasPerm(ctx.from!.id, "moderation"))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, action, id] = ctx.match as RegExpMatchArray;
    const review = await getReviewById(id);
    if (!review) return ctx.answerCallbackQuery({ text: "Отзыв не найден (удалён?)." });
    const status: ReviewStatus = action === "a" ? "approved" : "rejected";
    await setReviewStatus(id, status);
    await ctx.answerCallbackQuery({
      text: status === "approved" ? "✅ Опубликован на сайте" : "Отклонён",
    });
    const card = moderationCard(review).replace(
      "(ждёт проверки)",
      status === "approved" ? "· опубликован" : "· отклонён",
    );
    await ctx
      .editMessageText(card, { parse_mode: "HTML", reply_markup: moderationKeyboard(id, status) })
      .catch(() => {});
  });
}
