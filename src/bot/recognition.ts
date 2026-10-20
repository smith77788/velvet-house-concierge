import { InlineKeyboard, Keyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, guestLocale, notifyAdmins } from "@/server/inquiry";
import { CLIENT_STATUSES, actorName } from "@/server/crm";
import { hasPerm } from "@/server/telegram-auth";
import {
  confirmUsernameMatch,
  greetStatus,
  recognizeByPhone,
  usernameMatch,
  type Recognized,
} from "@/server/recognition";
import { guestMenuReplyKeyboard } from "./guest-menu";
import { recordBotError } from "./status";

// Bot side of recognising people from the agency's base (src/server/recognition.ts):
// "I've been your guest before" with Telegram's own contact button and a
// manager card for @username matches.
//
// Callback data: "rcm:<client uuid>:<tg id>" (join), "rcx" (not them).

type Lang = "ru" | "en" | "ar";

const T = {
  ru: {
    ask:
      "↩ <b>Уже были нашим гостем?</b>\n\n" +
      "Если вы обращались к нам по телефону или через менеджера, подтвердите номер одной кнопкой ниже. " +
      "Мы найдём вашу карточку и вернём статус, историю и вашего менеджера.\n\n" +
      "<i>Если не найдём, номер не сохраним.</i>",
    share: "📱 Подтвердить номер",
    later: "Не сейчас",
    welcome: "↩ <b>С возвращением!</b> Мы вас узнали: история и ваш менеджер на месте.",
    status: { regular: "Ваш статус «Постоянный гость» сохранён.", vip: "Ваш статус VIP сохранён." },
    write: "Напишите сюда, что хотите, — ответит ваш менеджер.",
    already: "Этот номер уже в вашем профиле, всё на месте.",
    none: "Не нашли карточку с этим номером. Ничего страшного: номер мы не сохранили, а начать можно прямо сейчас.",
    ambiguous: "С этим номером несколько карточек. Менеджер проверит и свяжет их с вами вручную.",
    notOwn: "Подтвердить можно только свой номер — кнопкой ниже.",
    expired:
      "Срок этой ссылки истёк. Попросите менеджера прислать новую или подтвердите номер: ☰ Меню → Ещё.",
    failed: "Не получилось. Попробуйте чуть позже.",
  },
  en: {
    ask:
      "↩ <b>Been our guest before?</b>\n\n" +
      "If you contacted us by phone or through a manager, confirm your number with one tap below. " +
      "We'll find your card and bring back your status, history and your manager.\n\n" +
      "<i>If we don't find it, we won't keep the number.</i>",
    share: "📱 Confirm my number",
    later: "Not now",
    welcome: "↩ <b>Welcome back!</b> We know you: your history and your manager are here.",
    status: { regular: "Your Regular guest status is kept.", vip: "Your VIP status is kept." },
    write: "Write here whatever you need — your manager will answer.",
    already: "This number is already in your profile; everything is in place.",
    none: "We didn't find a card with this number. No problem: we didn't keep it, and you can start right now.",
    ambiguous:
      "Several cards have this number. A manager will check and link the right one by hand.",
    notOwn: "Only your own number can be confirmed — use the button below.",
    expired:
      "This link has expired. Ask your manager for a new one or confirm your number: ☰ Menu → More.",
    taken:
      "This link has already been used. If that's a mistake, write here and a manager will sort it out.",
    failed: "That didn't work. Please try a little later.",
  },
  ar: {
    ask:
      "↩ <b>هل كنت ضيفنا من قبل؟</b>\n\n" +
      "إن تواصلت معنا هاتفيًا أو عبر مدير، أكّد رقمك بضغطة واحدة أدناه. " +
      "سنجد بطاقتك ونعيد مستواك وسجلّك ومديرك.\n\n" +
      "<i>إن لم نجدها فلن نحتفظ بالرقم.</i>",
    share: "📱 أكّد رقمي",
    later: "ليس الآن",
    welcome: "↩ <b>أهلًا بعودتك!</b> عرفناك: سجلّك ومديرك هنا.",
    status: { regular: "تم الاحتفاظ بمستوى «ضيف دائم».", vip: "تم الاحتفاظ بمستوى VIP." },
    write: "اكتب هنا ما تريد وسيجيبك مديرك.",
    already: "هذا الرقم موجود في ملفك بالفعل، كل شيء في مكانه.",
    none: "لم نجد بطاقة بهذا الرقم. لا بأس: لم نحتفظ بالرقم، ويمكنك البدء الآن.",
    ambiguous: "هناك عدة بطاقات بهذا الرقم. سيتحقق المدير ويربط الصحيحة يدويًا.",
    notOwn: "يمكن تأكيد رقمك أنت فقط — بالزر أدناه.",
    failed: "لم ينجح ذلك. حاول بعد قليل.",
  },
} satisfies Record<Lang, Record<string, unknown>>;

const statusLabel = (v: string) => CLIENT_STATUSES.find((s) => s.value === v)?.label ?? v;

function welcomeText(lang: Lang, card: Recognized): string {
  const t = T[lang];
  const st = greetStatus(card.status);
  return [t.welcome, st ? t.status[st] : "", t.write].filter(Boolean).join("\n");
}

async function tellManagers(card: Recognized, how: string): Promise<void> {
  await notifyAdmins(
    [
      `↩ <b>Из вашей базы вернулся клиент</b> (${how})`,
      `${esc(card.displayName || "без имени")} · ${esc(statusLabel(card.status))}`,
      card.manager ? `Менеджер: ${esc(card.manager)}` : "Менеджер не назначен",
      "Он сам открыл бота, так что ему можно написать.",
    ].join("\n"),
  ).catch((e) => console.warn("[recognition] notify failed:", (e as Error).message));
}

/** "Been our guest before?" with Telegram's own contact button. */
export async function askPhone(ctx: Context): Promise<void> {
  const lang = guestLocale(ctx.from?.language_code);
  const t = T[lang];
  await ctx.reply(t.ask, {
    parse_mode: "HTML",
    reply_markup: new Keyboard().requestContact(t.share).row().text(t.later).resized().oneTime(),
  });
}

/**
 * A new bot user whose @username matches a card without Telegram: managers
 * get a card to confirm. Nothing is said to the guest.
 */
export async function offerUsernameMatch(from: { id: number; username?: string }): Promise<void> {
  try {
    const match = await usernameMatch(from);
    if (!match) return;
    await notifyAdmins(
      [
        "↩ <b>Возможно, вернулся клиент из базы</b>",
        `@${esc(from.username ?? "")} открыл бота. В базе есть карточка с этим юзернеймом без Telegram:`,
        `${esc(match.displayName || "без имени")} · ${esc(statusLabel(match.status))}` +
          (match.manager ? ` · ${esc(match.manager)}` : ""),
        "",
        "Юзернейм могли передать другому человеку, поэтому объединяю только после вашего подтверждения.",
      ].join("\n"),
      new InlineKeyboard()
        .text("✓ Это он, объединить", `rcm:${match.clientId}:${from.id}`)
        .text("Не он", "rcx"),
    );
  } catch (e) {
    console.warn("[recognition] username check failed:", (e as Error).message);
  }
}

export function registerRecognition(bot: Bot, opts: { isAdmin: (id?: number) => boolean }): void {
  bot.callbackQuery("gm:recall", async (ctx) => {
    await ctx.answerCallbackQuery();
    await askPhone(ctx);
  });

  bot.on("message:contact", async (ctx, next) => {
    if (ctx.chat.type !== "private" || opts.isAdmin(ctx.from.id)) return next();
    const lang = guestLocale(ctx.from.language_code);
    const t = T[lang];
    const menu = { reply_markup: guestMenuReplyKeyboard(lang) };
    if (ctx.message.contact.user_id !== ctx.from.id) {
      await ctx.reply(t.notOwn);
      return;
    }
    if (!dbAvailable()) {
      await ctx.reply(t.failed, menu);
      return;
    }
    try {
      const r = await recognizeByPhone(ctx.from, ctx.message.contact.phone_number);
      if (r.kind === "linked") {
        await ctx.reply(welcomeText(lang, r.card), { parse_mode: "HTML", ...menu });
        await tellManagers(r.card, "подтвердил номер");
      } else {
        await ctx.reply(t[r.kind], menu);
        if (r.kind === "ambiguous")
          await notifyAdmins(
            `↩ Гость (Telegram ID <code>${ctx.from.id}</code>) подтвердил номер, который есть в нескольких карточках. Свяжите вручную.`,
          ).catch(() => undefined);
      }
    } catch (e) {
      console.error("[recognition] phone failed:", e);
      recordBotError(e);
      await ctx.reply(t.failed, menu).catch(() => undefined);
    }
  });

  bot.hears(
    Object.values(T).map((t) => t.later),
    async (ctx, next) => {
      if (opts.isAdmin(ctx.from?.id)) return next();
      const lang = guestLocale(ctx.from?.language_code);
      await ctx.reply("👌", { reply_markup: guestMenuReplyKeyboard(lang) });
    },
  );

  bot.callbackQuery(/^rcm:([0-9a-f-]{36}):(\d{1,20})$/, async (ctx) => {
    if (!opts.isAdmin(ctx.from.id) || !hasPerm(ctx.from.id, "leads")) {
      await ctx.answerCallbackQuery({ text: "Нет прав на это действие.", show_alert: true });
      return;
    }
    try {
      const card = await confirmUsernameMatch(
        ctx.match[1],
        Number(ctx.match[2]),
        actorName(ctx.from),
      );
      await ctx.answerCallbackQuery({ text: card ? "Объединено" : "Уже не актуально" });
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
      if (card)
        await ctx.reply(`✓ Объединено: ${esc(card.displayName || "клиент")}.`, {
          parse_mode: "HTML",
        });
    } catch (e) {
      console.error("[recognition] confirm failed:", e);
      recordBotError(e);
      await ctx.answerCallbackQuery({ text: (e as Error).message.slice(0, 180), show_alert: true });
    }
  });

  bot.callbackQuery("rcx", async (ctx) => {
    await ctx.answerCallbackQuery({ text: "Оставлено как есть" });
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
  });
}
