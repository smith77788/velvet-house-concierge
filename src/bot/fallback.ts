import { GrammyError } from "grammy";

// The last line of defence when a handler throws: the person who wrote or
// tapped something hears that it didn't work, instead of silence (a message
// with no answer, a button that only stops spinning). Every handler that can
// say something more specific already does; this covers the rest.

type Locale = "ru" | "en" | "ar";

export const FAILURE_TEXT = {
  ru: {
    message:
      "Что-то пошло не так на нашей стороне. Если ответа не было, попробуйте ещё раз через минуту или просто напишите консьержу сюда.",
    button: "Не получилось. Попробуйте ещё раз через минуту.",
    payment:
      "Оплата прошла, но мы не смогли сразу её обработать. Менеджер уже видит её и всё проверит, платить повторно не нужно.",
    checkout: "Оплата сейчас недоступна. Попробуйте через минуту.",
    stale: "Эта кнопка устарела. Откройте меню заново: /menu",
    unavailable: "Этот раздел временно недоступен. Попробуйте чуть позже: /menu",
  },
  en: {
    message:
      "Something went wrong on our side. If you got no answer, please try again in a minute, or simply write to the concierge here.",
    button: "That didn't work. Please try again in a minute.",
    payment:
      "Your payment went through, but we couldn't process it right away. The manager already sees it and will sort it out; there is no need to pay again.",
    checkout: "Payment is unavailable right now. Please try again in a minute.",
    stale: "This button is out of date. Open the menu again: /menu",
    unavailable: "This section is temporarily unavailable. Please try again a little later: /menu",
  },
  ar: {
    message:
      "حدث خطأ من جهتنا. إن لم يصلك رد، حاول مجددًا بعد دقيقة، أو اكتب إلى الكونسيرج هنا مباشرة.",
    button: "لم ينجح ذلك. حاول مجددًا بعد دقيقة.",
    payment:
      "تمّ الدفع لكن تعذّرت معالجته فورًا. المدير يراه بالفعل وسيتولى الأمر، ولا حاجة للدفع مرة أخرى.",
    checkout: "الدفع غير متاح الآن. حاول مجددًا بعد دقيقة.",
    stale: "هذا الزر قديم. افتح القائمة من جديد: /menu",
    unavailable: "هذا القسم غير متاح مؤقتًا. حاول مجددًا بعد قليل: /menu",
  },
} satisfies Record<Locale, Record<string, string>>;

/** A section that needs the database while it is down: say so instead of staying silent. */
export function unavailableText(ctx: { from?: { language_code?: string } }): string {
  return FAILURE_TEXT[fallbackLocale(ctx.from?.language_code)].unavailable;
}

export function fallbackLocale(languageCode?: string): Locale {
  const code = String(languageCode ?? "ru").toLowerCase();
  return code.startsWith("ru") ? "ru" : code.startsWith("ar") ? "ar" : "en";
}

/**
 * Whether telling the person "it didn't work" makes sense. Not when Telegram
 * itself says the chat is gone (blocked bot, deleted account): another message
 * would fail the same way. Not for harmless edit races ("message is not
 * modified", an expired button answer): the action itself went through.
 */
export function worthApologizing(error: unknown): boolean {
  if (!(error instanceof GrammyError)) return true;
  // 403: the chat is gone; 409/429: Telegram is refusing us right now.
  if ([403, 409, 429].includes(error.error_code)) return false;
  // "chat not found" / "user is deactivated": a message to someone else (a
  // manager, a model) failed; the person here may well have been answered.
  return !/message is not modified|query is too old|query ID is invalid|message to edit not found|chat not found|user is deactivated/i.test(
    error.description,
  );
}

const APOLOGY_GAP_MS = 60_000;
const lastApology = new Map<number, number>();

/**
 * One apology per chat a minute: a burst of failing updates (the base is down
 * and the guest keeps tapping) must not turn into a burst of messages.
 */
export function claimApology(chatId: number, now = Date.now()): boolean {
  const last = lastApology.get(chatId);
  if (last !== undefined && now - last < APOLOGY_GAP_MS) return false;
  lastApology.set(chatId, now);
  if (lastApology.size > 5_000) {
    for (const [id, at] of lastApology) if (now - at >= APOLOGY_GAP_MS) lastApology.delete(id);
  }
  return true;
}

/** Test hook: forget who was already told. */
export function resetApologies(): void {
  lastApology.clear();
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Tell the person behind a failed update that it didn't work, in their
 * language. Never throws: it runs inside bot.catch.
 */
export async function apologizeForFailure(ctx: any, error: unknown): Promise<void> {
  try {
    const from = ctx.from;
    if (!from || from.is_bot) return;
    const t = FAILURE_TEXT[fallbackLocale(from.language_code)];
    // Unanswered, Telegram cancels the payment after 10 seconds with a vague
    // error; a payment handler that threw still gets a clear "no". A second
    // answer (the handler did answer) is rejected and ignored.
    if (ctx.preCheckoutQuery) {
      await ctx.answerPreCheckoutQuery(false, { error_message: t.checkout }).catch(() => {});
      return;
    }
    if (!worthApologizing(error)) {
      if (ctx.callbackQuery) await ctx.answerCallbackQuery().catch(() => {});
      return;
    }
    if (ctx.callbackQuery) {
      // A toast on the button is enough; if the handler had already answered
      // it, the toast is refused and a message in the chat says it instead.
      const toasted = await ctx
        .answerCallbackQuery({ text: t.button })
        .then(() => true)
        .catch(() => false);
      if (toasted) return;
    }
    const chat = ctx.chat;
    if (!chat || chat.type !== "private" || !claimApology(chat.id)) return;
    const paid = !!ctx.message?.successful_payment;
    await ctx.api.sendMessage(chat.id, paid ? t.payment : t.message).catch(() => {});
  } catch {
    /* the fallback must never become a second failure */
  }
}
