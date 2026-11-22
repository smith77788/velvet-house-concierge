import type { Bot, Context } from "grammy";
import { hasPerm } from "@/server/telegram-auth";
import { dbAvailable, getLeadById } from "@/server/db";
import { saveAvailabilityWatch } from "@/server/watchlists";
import { webAppUrl } from "@/server/webapp-url";
import {
  HAPPY_RATING,
  afterRatingKeyboard,
  afterRatingText,
  alertLowRating,
  findByPrompt,
  liveProfileOf,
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
    // The moment a guest is happiest is the moment to show the way back:
    // book her again in one tap, or be told when she is free. An unhappy
    // guest gets an apology and a manager who writes personally.
    const happy = rating >= HAPPY_RATING;
    const profile = happy ? await liveProfileOf(lead).catch(() => null) : null;
    const kb = happy ? afterRatingKeyboard(webAppUrl(), lead.id, profile, lead.locale) : undefined;
    await ctx
      .editMessageText(
        `${reviewText("invite", lead.locale)}\n\n${stars(rating)}` +
          (happy ? "" : `\n\n${afterRatingText("sorry", lead.locale)}`),
        kb ? { reply_markup: kb } : undefined,
      )
      .catch(() => {});
    if (!happy)
      await alertLowRating(lead, rating).catch((e) =>
        console.warn("[reviews] low rating alert failed:", (e as Error).message),
      );
    const prompt = await ctx.reply(reviewText("askText", lead.locale), {
      reply_markup: { force_reply: true, input_field_placeholder: "…" },
    });
    await setPromptMessage(review.id, prompt.message_id);
    await notifyModerators(review);
  });

  // «Сообщить, когда она свободна» under a happy rating.
  bot.callbackQuery(new RegExp(`^rw:(${UUID})$`), async (ctx) => {
    const lead = dbAvailable() ? await getLeadById(ctx.match![1]) : null;
    if (!lead || !ctx.from || Number(lead.tg_user_id) !== ctx.from.id || !lead.profile_id)
      return ctx.answerCallbackQuery();
    try {
      await saveAvailabilityWatch({
        userId: ctx.from.id,
        username: ctx.from.username,
        firstName: ctx.from.first_name,
        profileId: lead.profile_id,
      });
      await ctx.answerCallbackQuery({
        text: afterRatingText("watchOk", lead.locale),
        show_alert: true,
      });
      const profile = await liveProfileOf(lead).catch(() => null);
      await ctx
        .editMessageReplyMarkup({
          reply_markup: afterRatingKeyboard(webAppUrl(), lead.id, profile, lead.locale, {
            watch: false,
          }),
        })
        .catch(() => {});
    } catch (e) {
      console.warn("[reviews] watch not saved:", (e as Error).message);
      await ctx.answerCallbackQuery({
        text: afterRatingText("watchFail", lead.locale),
        show_alert: true,
      });
    }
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
