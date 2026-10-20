import { InlineKeyboard, type Bot } from "grammy";
import type { InlineQueryResult } from "grammy/types";
import { dbAvailable, sql } from "@/server/db";
import { vanishTimerOf } from "@/server/vanish";
import { ensureMember, refLink } from "@/server/loyalty";
import { PASS_DAYS, createPass, inviteSig, isNewToClub, passQuota } from "@/server/gifts";
import { guestLocale } from "@/server/inquiry";
import { recordBotError } from "./status";

// Inline mode: in any Telegram chat a guest types @<bot> and sends a friend an
// invitation without leaving the conversation (and without copying links).
// • A guest pass card: the friend taps the button and gets their own 48-hour
//   pass; the pass is only taken from the giver's quota at that moment, and
//   the card closes after one use, so a group chat can't drain it.
// • A personal recommendation card with the guest's referral link.
// The card texts are neutral: nothing in the chat names the agency.
// • The private console: the button above the results shows the guest their
//   own request status and opens their room in the Mini App. Inline results
//   are visible only to the person typing, so in the middle of any chat the
//   guest checks on their evening and nobody else sees a thing until they
//   send something themselves.
// Requires inline mode to be switched on for the bot in @BotFather (/setinline).

const CLAIM_RE = /^ip:(\d{1,20}):([0-9a-f]{12})$/;

// Inline cards already used, or being claimed right now (one pass per card,
// even with two quick taps). Bounded: old cards matter less than memory.
const claimed = new Set<string>();
const CLAIMED_MAX = 5000;

const hours = PASS_DAYS * 24;

/** Card and alert texts: the card in the sender's language, alerts in the tapper's. */
export const IT = {
  ru: {
    passTitle: `🎟 Гостевой пропуск на ${hours} часов`,
    passDesc: (left: number) => `Бесплатно для нового гостя. Осталось в этом месяце: ${left}`,
    passCard: `🎟 Для вас приглашение (18+): пропуск на ${hours} часов. Нажмите кнопку, он сработает один раз.`,
    passButton: "🎟 Получить пропуск",
    refTitle: "✦ Порекомендовать нас другу",
    refDesc: "Личная ссылка: когда друг станет гостем, ваш статус вырастет",
    refCard: "✦ Рекомендую закрытый консьерж-сервис (18+). Всё конфиденциально.",
    open: "Открыть",
    openBot: "Открыть бота",
    unavailable: "Приглашение недоступно.",
    own: "Это ваше приглашение: его открывает тот, кому вы его отправили.",
    taken: "Этот пропуск уже получили.",
    notNew: "Гостевой пропуск только для тех, кто ещё не пользовался закрытым каталогом.",
    limit: "У отправителя закончились пропуска на этот месяц.",
    revoked: "Приглашение больше не действует.",
    received: "🎟 Приглашение получено.",
    failed: "Не получилось. Попробуйте чуть позже.",
  },
  en: {
    passTitle: `🎟 A ${hours}-hour guest pass`,
    passDesc: (left: number) => `Free for a new guest. Left this month: ${left}`,
    passCard: `🎟 An invitation for you (18+): a ${hours}-hour pass. Tap the button; it works once.`,
    passButton: "🎟 Get the pass",
    refTitle: "✦ Recommend us to a friend",
    refDesc: "A personal link: when your friend becomes a guest, your status grows",
    refCard: "✦ I recommend a private concierge service (18+). Everything is confidential.",
    open: "Open",
    openBot: "Open the bot",
    unavailable: "This invitation is unavailable.",
    own: "This is your invitation: it's for the person you sent it to.",
    taken: "This pass has already been taken.",
    notNew: "A guest pass is only for people who haven't used the private catalogue before.",
    limit: "The sender has no passes left this month.",
    revoked: "This invitation is no longer valid.",
    received: "🎟 Invitation taken.",
    failed: "That didn't work. Please try again a little later.",
  },
  ar: {
    passTitle: `🎟 تصريح ضيف لمدة ${hours} ساعة`,
    passDesc: (left: number) => `مجاني لضيف جديد. المتبقي هذا الشهر: ${left}`,
    passCard: `🎟 دعوة لك (‎18+‎): تصريح لمدة ${hours} ساعة. اضغط الزر، يعمل مرة واحدة.`,
    passButton: "🎟 احصل على التصريح",
    refTitle: "✦ أوصِ بنا صديقًا",
    refDesc: "رابط شخصي: عندما يصبح صديقك ضيفًا يرتفع مستواك",
    refCard: "✦ أوصي بخدمة كونسيرج خاصة (‎18+‎). كل شيء بسرية تامة.",
    open: "افتح",
    openBot: "افتح البوت",
    unavailable: "هذه الدعوة غير متاحة.",
    own: "هذه دعوتك: يفتحها من أرسلتها إليه.",
    taken: "حصل أحدهم على هذا التصريح بالفعل.",
    notNew: "تصريح الضيف مخصّص لمن لم يستخدم الكتالوج الخاص من قبل.",
    limit: "نفدت تصاريح المُرسِل لهذا الشهر.",
    revoked: "هذه الدعوة لم تعد صالحة.",
    received: "🎟 تم استلام الدعوة.",
    failed: "لم ينجح ذلك. حاول مرة أخرى بعد قليل.",
  },
};

type Lang = keyof typeof IT;

const CONSOLE = {
  ru: {
    status: { new: "принят", in_progress: "в работе", done: "состоялся", lost: "закрыт" },
    request: (st: string) => `🔒 Ваш запрос: ${st} · открыть`,
    room: "🔒 Мой приватный кабинет",
    vanish: "🫥 ",
  },
  en: {
    status: { new: "received", in_progress: "in progress", done: "took place", lost: "closed" },
    request: (st: string) => `🔒 Your request: ${st} · open`,
    room: "🔒 My private room",
    vanish: "🫥 ",
  },
  ar: {
    status: { new: "مستلم", in_progress: "قيد التنفيذ", done: "تم", lost: "مغلق" },
    request: (st: string) => `🔒 طلبك: ${st} · افتح`,
    room: "🔒 غرفتي الخاصة",
    vanish: "🫥 ",
  },
} satisfies Record<Lang, unknown>;

/** The guest's latest request status in the last 30 days, or null. */
async function latestRequestStatus(
  userId: number,
): Promise<"new" | "in_progress" | "done" | "lost" | null> {
  const [r] = await sql()<{ status: string; outcome: string | null }[]>`
    SELECT status, outcome FROM leads
    WHERE tg_user_id = ${userId} AND created_at > now() - interval '30 days'
    ORDER BY created_at DESC LIMIT 1`;
  if (!r) return null;
  if (r.status === "closed") return r.outcome === "lost" ? "lost" : "done";
  return r.status === "in_progress" ? "in_progress" : "new";
}

/** Text of the private console button above the inline results. */
export function consoleButtonText(
  lang: Lang,
  status: "new" | "in_progress" | "done" | "lost" | null,
  vanishing: boolean,
): string {
  const c = CONSOLE[lang];
  return (vanishing ? c.vanish : "") + (status ? c.request(c.status[status]) : c.room);
}

export function registerInline(bot: Bot, webAppUrl = ""): void {
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";
  bot.on("inline_query", async (ctx) => {
    const from = ctx.inlineQuery.from;
    const t = IT[guestLocale(from.language_code)];
    const results: InlineQueryResult[] = [];
    let status: Awaited<ReturnType<typeof latestRequestStatus>> = null;
    try {
      if (dbAvailable()) {
        const quota = await passQuota(from.id).catch(() => null);
        if (quota?.scope && quota.left > 0) {
          results.push({
            type: "article",
            id: "pass",
            title: t.passTitle,
            description: t.passDesc(quota.left),
            input_message_content: { message_text: t.passCard },
            reply_markup: new InlineKeyboard().text(
              t.passButton,
              `ip:${from.id}:${inviteSig(from.id)}`,
            ),
          });
        }
        status = await latestRequestStatus(from.id).catch(() => null);
        const member = await ensureMember(from.id);
        results.push({
          type: "article",
          id: "ref",
          title: t.refTitle,
          description: t.refDesc,
          input_message_content: { message_text: t.refCard },
          reply_markup: new InlineKeyboard().url(t.open, refLink(ctx.me.username, member.ref_code)),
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
        button: app
          ? {
              text: consoleButtonText(
                guestLocale(from.language_code),
                status,
                vanishTimerOf(from.id) > 0,
              ),
              web_app: { url: `${app}/me` },
            }
          : { text: t.openBot, start_parameter: "gift" },
      })
      .catch((e) => console.warn("[inline] answer failed:", (e as Error).message));
  });

  bot.callbackQuery(CLAIM_RE, async (ctx) => {
    const [, rawGiver, sig] = ctx.match as RegExpMatchArray;
    const giverId = Number(rawGiver);
    const inlineId = ctx.callbackQuery.inline_message_id;
    const t = IT[guestLocale(ctx.from.language_code)];
    if (sig !== inviteSig(giverId) || !dbAvailable()) {
      return ctx.answerCallbackQuery({ text: t.unavailable, show_alert: true });
    }
    if (ctx.from.id === giverId) {
      return ctx.answerCallbackQuery({
        text: t.own,
        show_alert: true,
      });
    }
    if (inlineId && claimed.has(inlineId)) {
      return ctx.answerCallbackQuery({ text: t.taken, show_alert: true });
    }
    // Taken before the first await: two quick taps on one card used to both
    // get past the check above and spend two of the giver's passes.
    if (inlineId) {
      if (claimed.size >= CLAIMED_MAX) claimed.clear();
      claimed.add(inlineId);
    }
    let spent = false;
    try {
      if (!(await isNewToClub(ctx.from.id))) {
        return ctx.answerCallbackQuery({ text: t.notNew, show_alert: true });
      }
      const res = await createPass(giverId);
      if (!res.ok) {
        return ctx.answerCallbackQuery({
          text: res.reason === "limit" ? t.limit : t.revoked,
          show_alert: true,
        });
      }
      spent = true;
      if (inlineId) {
        await ctx.api.editMessageTextInline(inlineId, t.received).catch(() => undefined);
      }
      // Opens the bot on this pass; the friend confirms 18+ there.
      await ctx.answerCallbackQuery({ url: `https://t.me/${ctx.me.username}?start=g_${res.code}` });
    } catch (e) {
      console.error("[inline] claim failed:", e);
      recordBotError(e);
      await ctx.answerCallbackQuery({ text: t.failed, show_alert: true }).catch(() => undefined);
    } finally {
      // No pass left this card: someone else may still use it.
      if (inlineId && !spent) claimed.delete(inlineId);
    }
  });
}
