import { InlineKeyboard, type Bot } from "grammy";
import type { InlineQueryResult } from "grammy/types";
import { dbAvailable } from "@/server/db";
import { ensureMember, refLink } from "@/server/loyalty";
import { PASS_DAYS, createPass, inviteSig, isNewToClub, passQuota } from "@/server/gifts";
import { recordBotError } from "./status";

// Inline mode: in any Telegram chat a guest types @<bot> and sends a friend an
// invitation without leaving the conversation (and without copying links).
// • A guest pass card: the friend taps the button and gets their own 48-hour
//   pass; the pass is only taken from the giver's quota at that moment, and
//   the card closes after one use, so a group chat can't drain it.
// • A personal recommendation card with the guest's referral link.
// The card texts are neutral: nothing in the chat names the agency.
// Requires inline mode to be switched on for the bot in @BotFather (/setinline).

const CLAIM_RE = /^ip:(\d{1,20}):([0-9a-f]{12})$/;

// Inline cards already used (one pass per card, even with two quick taps).
const claimed = new Set<string>();

export function registerInline(bot: Bot): void {
  bot.on("inline_query", async (ctx) => {
    const from = ctx.inlineQuery.from;
    const results: InlineQueryResult[] = [];
    try {
      if (dbAvailable()) {
        const quota = await passQuota(from.id).catch(() => null);
        if (quota?.scope && quota.left > 0) {
          results.push({
            type: "article",
            id: "pass",
            title: `🎟 Гостевой пропуск на ${PASS_DAYS * 24} часов`,
            description: `Бесплатно для нового гостя. Осталось в этом месяце: ${quota.left}`,
            input_message_content: {
              message_text:
                `🎟 Для вас приглашение (18+): пропуск на ${PASS_DAYS * 24} часов. ` +
                "Нажмите кнопку, он сработает один раз.",
            },
            reply_markup: new InlineKeyboard().text(
              "🎟 Получить пропуск",
              `ip:${from.id}:${inviteSig(from.id)}`,
            ),
          });
        }
        const member = await ensureMember(from.id);
        results.push({
          type: "article",
          id: "ref",
          title: "✦ Порекомендовать нас другу",
          description: "Личная ссылка: когда друг станет гостем, ваш статус вырастет",
          input_message_content: {
            message_text: "✦ Рекомендую закрытый консьерж-сервис (18+). Всё конфиденциально.",
          },
          reply_markup: new InlineKeyboard().url(
            "Открыть",
            refLink(ctx.me.username, member.ref_code),
          ),
        });
      }
    } catch (e) {
      console.error("[inline] query failed:", e);
      recordBotError(e);
    }
    await ctx
      .answerInlineQuery(results, {
        cache_time: 10,
        is_personal: true,
        button: { text: "Открыть бота", start_parameter: "gift" },
      })
      .catch((e) => console.warn("[inline] answer failed:", (e as Error).message));
  });

  bot.callbackQuery(CLAIM_RE, async (ctx) => {
    const [, rawGiver, sig] = ctx.match as RegExpMatchArray;
    const giverId = Number(rawGiver);
    const inlineId = ctx.callbackQuery.inline_message_id;
    if (sig !== inviteSig(giverId) || !dbAvailable()) {
      return ctx.answerCallbackQuery({ text: "Приглашение недоступно.", show_alert: true });
    }
    if (ctx.from.id === giverId) {
      return ctx.answerCallbackQuery({
        text: "Это ваше приглашение: его открывает тот, кому вы его отправили.",
        show_alert: true,
      });
    }
    if (inlineId && claimed.has(inlineId)) {
      return ctx.answerCallbackQuery({ text: "Этот пропуск уже получили.", show_alert: true });
    }
    try {
      if (!(await isNewToClub(ctx.from.id))) {
        return ctx.answerCallbackQuery({
          text: "Гостевой пропуск только для тех, кто ещё не пользовался закрытым каталогом.",
          show_alert: true,
        });
      }
      const res = await createPass(giverId);
      if (!res.ok) {
        return ctx.answerCallbackQuery({
          text:
            res.reason === "limit"
              ? "У отправителя закончились пропуска на этот месяц."
              : "Приглашение больше не действует.",
          show_alert: true,
        });
      }
      if (inlineId) {
        claimed.add(inlineId);
        await ctx.api
          .editMessageTextInline(inlineId, "🎟 Приглашение получено.")
          .catch(() => undefined);
      }
      // Opens the bot on this pass; the friend confirms 18+ there.
      await ctx.answerCallbackQuery({ url: `https://t.me/${ctx.me.username}?start=g_${res.code}` });
    } catch (e) {
      console.error("[inline] claim failed:", e);
      recordBotError(e);
      await ctx
        .answerCallbackQuery({ text: "Не получилось. Попробуйте чуть позже.", show_alert: true })
        .catch(() => undefined);
    }
  });
}
