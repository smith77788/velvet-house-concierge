import { InlineKeyboard, type Api, type Bot, type Context } from "grammy";
import { claimSetting, dbAvailable, listPrivateProfiles } from "@/server/db";
import { todayKey } from "@/lib/calendar";
import { escapeHtml as esc, guestLocale, notifyAdmins } from "@/server/inquiry";
import {
  ALL_CITIES,
  clubDescription,
  CLUB_PLANS,
  clubPrices,
  describeGrants,
  encodePayload,
  findPayment,
  fmtUsd,
  formatDate,
  FOREVER_DAYS,
  FOREVER_PLAN,
  getAccess,
  ownsForever,
  getClubStats,
  getClubFunnel,
  offeredPlan,
  planToSell,
  grantAccess,
  grantRequestedAccess,
  invoiceTitle,
  isValidScope,
  priceFor,
  scopeLabel,
  accessRequestKeyboard,
  accessRequestText,
  approveManualOrder,
  markRefunded,
  parsePayload,
  recordPayment,
  rejectManualOrder,
  revokeAccess,
  refundedDaysText,
  untilText,
  listAccessLog,
  listActiveGrants,
  listManualOrders,
  manualOrderKeyboard,
  allowAccessRequest,
  attachReceipt,
  findReceiptReuse,
  receiptReuseWarning,
  createManualOrder,
  manualClubOptions,
  manualOrderClientText,
  orderCode,
  pendingOrderFor,
  getGuestManualOrder,
  MANUAL_PAYMENT_METHODS,
  MANUAL_METHOD_LABEL,
  type ClubManualOrder,
  type ManualPaymentMethod,
  takeDueReminders,
  takeUnpaidOrders,
  takeUncheckedReceipts,
  takeLapsedOrders,
  getClubDigest,
  clubDigestText,
  RECEIPT_WAIT_MIN,
  takeAbandonedCheckouts,
  noteCheckout,
  type Reminder,
  STARS_INVOICE_MAX,
  starsPayable,
  splitStars,
  nextPart,
  openPartSet,
  partAmount,
  parsePartPayload,
  recordPaymentPart,
  clubPartInvoicePayload,
  findPaymentPart,
  partsOfPayment,
  markPartRefunded,
  SPLIT_CHARGE_PREFIX,
  type ClubPartPayload,
  type ClubPlan,
  type ClubPlanId,
  type AccessScope,
} from "@/server/club";
import { fmtParts, fmtThousands } from "@/lib/club-price-sync";
import { CITIES, cityName } from "@/lib/cities";
import { isListingPayload, markListingRefunded } from "@/server/listings";
import { agencyHour, guestHoursNow } from "@/server/reminders";
import { adminIdsWith, hasPerm, isOwnerId } from "@/server/telegram-auth";
import { logClubHistory } from "@/server/club-history";
import {
  claimPromo,
  consumePromo,
  createPromo,
  disablePromo,
  listPromos,
  priceForGuest,
  activeDiscount,
} from "@/server/club-promo";
import { createCryptoInvoice, cryptoPayEnabled, cryptoPrices } from "@/server/crypto-pay";
import { htmlToPlain, sendToGuest } from "@/server/guest-message";
import { recordBotError } from "./status";
import { storedGuestLang } from "./guest-lang";
import { placeManualOrder } from "@/server/manual-order";
import { reportError } from "@/server/alerts";
import { asSendError, retryInBackground } from "@/server/send-retry";
import {
  applyQuoteStarsPayment,
  applyQuoteStarsRefundNotice,
  parseQuoteStarsPayload,
  quoteStarsPreCheckoutProblem,
  type QuoteStarsCheckoutProblem,
} from "@/server/quote-lock-stars";
import { quoteStarsPayable } from "@/server/quote-lock";

/**
 * Paying a request's locked quote in Stars (the manager sends the invoice from
 * the panel): what the guest hears at checkout and after paying, per language.
 * It used to be Russian with the internal word "quote", and nothing at all
 * once the money was taken.
 */
export const QUOTE_PAY_TEXT = {
  ru: {
    stale: "Этот счёт устарел. Попросите менеджера прислать новый.",
    other_account: "Этот счёт выписан на другой аккаунт Telegram.",
    expired: "Срок этого счёта истёк. Попросите менеджера прислать новый.",
    amount_changed: "Сумма изменилась. Попросите менеджера прислать новый счёт.",
    closed: "Этот счёт уже оплачен или закрыт. Статус запроса: /profile",
    checkFailed: "Не удалось проверить счёт. Попробуйте ещё раз через минуту.",
    paid: "✅ Оплата получена. Условия по вашему запросу зафиксированы, менеджер подтвердит детали здесь. Статус: /profile",
    paidLater:
      "Оплата получена, но не привязалась к запросу автоматически. Менеджер уже видит её и всё проверит, платить повторно не нужно.",
  },
  en: {
    stale: "This invoice is out of date. Please ask the manager to send a new one.",
    other_account: "This invoice was issued to another Telegram account.",
    expired: "This invoice has expired. Please ask the manager to send a new one.",
    amount_changed: "The amount has changed. Please ask the manager to send a new invoice.",
    closed: "This invoice has already been paid or closed. Request status: /profile",
    checkFailed: "We couldn't check the invoice. Please try again in a minute.",
    paid: "✅ Payment received. The terms of your request are locked in, and the manager will confirm the details here. Status: /profile",
    paidLater:
      "Payment received, but it wasn't linked to your request automatically. The manager already sees it and will sort it out; there is no need to pay again.",
  },
  ar: {
    stale: "هذه الفاتورة قديمة. اطلب من المدير إرسال فاتورة جديدة.",
    other_account: "هذه الفاتورة صادرة لحساب Telegram آخر.",
    expired: "انتهت صلاحية هذه الفاتورة. اطلب من المدير إرسال فاتورة جديدة.",
    amount_changed: "تغيّر المبلغ. اطلب من المدير إرسال فاتورة جديدة.",
    closed: "هذه الفاتورة مدفوعة أو مغلقة بالفعل. حالة الطلب: /profile",
    checkFailed: "تعذّر التحقق من الفاتورة. حاول مجددًا بعد دقيقة.",
    paid: "✅ تم استلام الدفع. شروط طلبك مثبّتة، وسيؤكد المدير التفاصيل هنا. الحالة: /profile",
    paidLater:
      "تم استلام الدفع لكنه لم يُربط بطلبك تلقائيًا. المدير يراه بالفعل وسيتولى الأمر، ولا حاجة للدفع مرة أخرى.",
  },
} satisfies Record<"ru" | "en" | "ar", Record<QuoteStarsCheckoutProblem | string, string>>;

type ClubOptions = { isAdmin: (id?: number) => boolean; webAppUrl: string };

export { htmlToPlain, sendToGuest };

/**
 * Telegram refuses refundStarPayment with CHARGE_ALREADY_REFUNDED when the
 * Stars were already returned (e.g. through Telegram support, or a previous
 * /refund whose DB update failed). The money is back with the guest, so the
 * paid days must still be taken back.
 */
export function isAlreadyRefunded(e: unknown): boolean {
  const err = e as { description?: unknown; message?: unknown } | null;
  return /CHARGE_ALREADY_REFUNDED/i.test(String(err?.description ?? err?.message ?? ""));
}

const PLAN_LABEL: Record<string, string> = {
  month: "30 дней",
  year: "12 месяцев",
  forever: "навсегда",
};

// /paysupport and /terms in the guest's language: Telegram requires both for
// Stars payments, and a guest who can't read the terms doesn't pay.
const PAYSUPPORT_TEXT = {
  ru: [
    "<b>Поддержка по оплате</b>",
    "Если с оплатой доступа что-то пошло не так, напишите сюда одним сообщением, " +
      "что случилось, и менеджер ответит лично.",
    "Возврат звёзд возможен, если закрытым каталогом ещё не пользовались.",
  ],
  en: [
    "<b>Payment support</b>",
    "If something went wrong with paying for access, describe it here in one message " +
      "and a manager will answer you personally.",
    "Stars can be refunded if the private catalogue has not been used yet.",
  ],
  ar: [
    "<b>دعم الدفع</b>",
    "إذا حدثت مشكلة في دفع رسوم الوصول، اكتب ما حدث هنا في رسالة واحدة وسيرد عليك المدير شخصيًا.",
    "يمكن استرداد النجوم إذا لم يُستخدم الكتالوج الخاص بعد.",
  ],
};

const TERMS_TEXT = {
  ru: [
    "<b>Условия закрытого каталога</b>",
    "1. Только для совершеннолетних (18+).",
    "2. Оплата открывает просмотр анкет закрытого каталога навсегда: платёж разовый, без продлений. Это не " +
      "оплата встреч или каких-либо услуг моделей и не гарантия согласия модели на встречу. " +
      "Условия встречи согласовываются с консьержем отдельно.",
    "3. Оплата возможна в Telegram Stars, криптовалютой онлайн или переводом в рублях/криптовалюте через менеджера. Доступ открывается к выбранному охвату: все города или один город.",
    "4. При переводе менеджер проверяет оплату и вручную подтверждает доступ.",
    "5. Вопросы по оплате и возвратам: /paysupport.",
  ],
  en: [
    "<b>Private catalogue terms</b>",
    "1. Adults only (18+).",
    "2. Payment opens the private catalogue profiles forever: a one-time payment with no renewals. It is not " +
      "payment for meetings or any services of the models, and not a guarantee that a model agrees to meet. " +
      "Meeting terms are agreed with the concierge separately.",
    "3. You can pay with Telegram Stars, with crypto online or by a rouble/crypto transfer through a manager. Access opens for the chosen coverage: all cities or one city.",
    "4. For transfers, a manager checks the payment and confirms access manually.",
    "5. Payment and refund questions: /paysupport.",
  ],
  ar: [
    "<b>شروط الكتالوج الخاص</b>",
    "1. للبالغين فقط (‎18+‎).",
    "2. يفتح الدفع ملفات الكتالوج الخاص للأبد: دفعة واحدة بلا تجديد. وهو ليس دفعًا مقابل لقاءات أو أي خدمات " +
      "من العارضات، ولا يضمن موافقة العارضة على اللقاء. " +
      "تُتفق شروط اللقاء مع الكونسيرج بشكل منفصل.",
    "3. يمكن الدفع بنجوم Telegram أو بالعملات المشفرة عبر الإنترنت أو بتحويل بالروبل أو بالعملات المشفرة عبر المدير. يُفتح الوصول للنطاق المختار: كل المدن أو مدينة واحدة.",
    "4. عند التحويل يتحقق المدير من الدفع ويؤكد الوصول يدويًا.",
    "5. أسئلة الدفع والاسترداد: /paysupport.",
  ],
};

export const paysupportText = (languageCode?: string | null) =>
  PAYSUPPORT_TEXT[guestLocale(languageCode)].join("\n");
export const termsText = (languageCode?: string | null) =>
  TERMS_TEXT[guestLocale(languageCode)].join("\n");

type Lang = "ru" | "en" | "ar";

// The offer screens in the guest's language. Everything after the purchase
// (invoices, receipts, managers' cards) is unchanged.
const OFFER = {
  ru: {
    title: "<b>🔒 Закрытый каталог TRUMP CURVES</b>",
    about: "ТОП-модели, медийные личности и блогеры, которых нет в открытом каталоге.",
    promo: (code: string, pct: number) => `🎟 Ваш промокод ${code}: −${pct}% на оплату звёздами.`,
    yours: (g: string) => `✅ Ваш доступ: ${g}`,
    from: (price: string) => `${price}, доступ навсегда`,
    all: "Все города",
    one: "Один город на выбор",
    next: "Способ оплаты выберете на следующем шаге. Платёж разовый, без продлений. Условия: /terms",
    nextStars: "Оплатите кнопкой ниже. Платёж разовый, без продлений. Условия: /terms",
    rub: "💳 Рублями, переводом",
    stars: "⭐ Звёздами Telegram",
    rubTitle: "💳 Оплата рублями",
    cryptoTitle: "₿ Оплата криптовалютой",
    starsTitle: "⭐ Оплата звёздами Telegram",
    manualPick:
      "Нажмите на сумму: пришлём реквизиты. После перевода отправьте сюда квитанцию, менеджер проверит и откроет доступ навсегда.",
    starsPick: "Счёт придёт сюда, доступ откроется сразу после оплаты, навсегда.",
    inParts: (n: number) => `звёздами в ${fmtParts(n)}`,
    crypto: "₿ Криптой: USDT, USDC, BTC, ETH",
    pickCity: "🏙 Выбрать один город",
    allBtn: (price: string) => `💎 Все города · навсегда · ${price}`,
    oneBtn: (price: string) => `🏙 Один город · навсегда · ${price}`,
    allAbout: "Закрытые анкеты всех городов, навсегда. Открывается сразу после оплаты.",
    pickScope:
      "Выберите кнопкой ниже: все города или один город. Платёж разовый, без продлений. Условия: /terms",
    viaManager: "🔑 Получить доступ через менеджера",
    viaManagerShort: "🔑 Доступ через менеджера",
    gift: "🎁 Подарить доступ другу, анонимно",
    open: "Открыть закрытый каталог",
    back: "« Все города",
    backHome: "« Назад",
    otherCity: "« Другой город",
    citiesTitle: "<b>🏙 Закрытый каталог одного города</b>\nВыберите город:",
    cityAbout: "Доступ к закрытым анкетам только этого города. Открывается сразу после оплаты.",
    allCities: "все города",
    ownedAll: "✅ У вас доступ ко всем городам навсегда. Платить больше ничего не нужно.",
    ownedCity: (c: string) => `✅ У вас доступ к закрытому каталогу ${c} навсегда.`,
    owned: "У вас уже есть этот доступ навсегда, повторно платить не нужно.",
  },
  en: {
    title: "<b>🔒 TRUMP CURVES private catalogue</b>",
    about: "Top models, public figures and bloggers who are not in the open catalogue.",
    promo: (code: string, pct: number) =>
      `🎟 Your promo code ${code}: −${pct}% when paying with Stars.`,
    yours: (g: string) => `✅ Your access: ${g}`,
    from: (price: string) => `${price}, access forever`,
    all: "All cities",
    one: "One city of your choice",
    next: "You'll pick the payment method on the next step. One payment, no renewals. Terms: /terms",
    nextStars: "Pay with the button below. One payment, no renewals. Terms: /terms",
    rub: "💳 Roubles, by transfer",
    stars: "⭐ Telegram Stars",
    rubTitle: "💳 Pay in roubles",
    cryptoTitle: "₿ Pay with crypto",
    starsTitle: "⭐ Pay with Telegram Stars",
    manualPick:
      "Tap the amount: we'll send the details. After the transfer, send the receipt here; a manager checks it and opens access forever.",
    starsPick: "The invoice comes here; access opens right after payment, forever.",
    inParts: (n: number) => `in Stars: ${n} payments`,
    crypto: "₿ Crypto: USDT, USDC, BTC, ETH",
    pickCity: "🏙 Choose one city",
    allBtn: (price: string) => `💎 All cities · forever · ${price}`,
    oneBtn: (price: string) => `🏙 One city · forever · ${price}`,
    allAbout: "Private profiles in every city, forever. Opens right after payment.",
    pickScope: "Choose below: all cities or one city. One payment, no renewals. Terms: /terms",
    viaManager: "🔑 Get access through a manager",
    viaManagerShort: "🔑 Access through a manager",
    gift: "🎁 Give access to a friend, anonymously",
    open: "Open the private catalogue",
    back: "« All cities",
    backHome: "« Back",
    otherCity: "« Another city",
    citiesTitle: "<b>🏙 Private catalogue for one city</b>\nChoose a city:",
    cityAbout: "Access to this city's private profiles only. Opens right after payment.",
    allCities: "all cities",
    ownedAll: "✅ You have access to every city, forever. Nothing more to pay.",
    ownedCity: (c: string) => `✅ You have access to the private catalogue for ${c}, forever.`,
    owned: "You already have this access forever, no need to pay again.",
  },
  ar: {
    title: "<b>🔒 الكتالوج الخاص لدى TRUMP CURVES</b>",
    about: "عارضات بارزات وشخصيات عامة ومدوّنات غير موجودين في الكتالوج المفتوح.",
    promo: (code: string, pct: number) =>
      `🎟 رمز الخصم الخاص بك ${code}: ‎−${pct}%‎ عند الدفع بالنجوم.`,
    yours: (g: string) => `✅ وصولك: ${g}`,
    from: (price: string) => `${price}، وصول دائم`,
    all: "كل المدن",
    one: "مدينة واحدة من اختيارك",
    next: "ستختار طريقة الدفع في الخطوة التالية. دفعة واحدة بلا تجديد. الشروط: /terms",
    nextStars: "ادفع بالزر أدناه. دفعة واحدة بلا تجديد. الشروط: /terms",
    rub: "💳 بالروبل، بتحويل",
    stars: "⭐ بنجوم Telegram",
    rubTitle: "💳 الدفع بالروبل",
    cryptoTitle: "₿ الدفع بالعملات المشفرة",
    starsTitle: "⭐ الدفع بنجوم Telegram",
    manualPick:
      "اضغط على المبلغ: سنرسل بيانات التحويل. بعد التحويل أرسل الإيصال هنا، وسيتحقق المدير ويفتح الوصول الدائم.",
    starsPick: "ستصلك الفاتورة هنا، ويُفتح الوصول فور الدفع، للأبد.",
    inParts: (n: number) => `بالنجوم على ${n} دفعات`,
    crypto: "₿ بالعملات المشفرة: USDT وUSDC وBTC وETH",
    pickCity: "🏙 اختر مدينة واحدة",
    allBtn: (price: string) => `💎 كل المدن · دائم · ${price}`,
    oneBtn: (price: string) => `🏙 مدينة واحدة · دائم · ${price}`,
    allAbout: "الملفات الخاصة في كل المدن، للأبد. يُفتح فور الدفع.",
    pickScope: "اختر بالزر أدناه: كل المدن أو مدينة واحدة. دفعة واحدة بلا تجديد. الشروط: /terms",
    viaManager: "🔑 احصل على الوصول عبر المدير",
    viaManagerShort: "🔑 الوصول عبر المدير",
    gift: "🎁 أهدِ الوصول لصديق دون ذكر اسمك",
    open: "افتح الكتالوج الخاص",
    back: "« كل المدن",
    backHome: "« رجوع",
    otherCity: "« مدينة أخرى",
    citiesTitle: "<b>🏙 الكتالوج الخاص لمدينة واحدة</b>\nاختر مدينة:",
    cityAbout: "وصول إلى الملفات الخاصة لهذه المدينة فقط. يُفتح فور الدفع.",
    allCities: "كل المدن",
    ownedAll: "✅ لديك وصول دائم إلى كل المدن. لا حاجة لأي دفع إضافي.",
    ownedCity: (c: string) => `✅ لديك وصول دائم إلى الكتالوج الخاص في ${c}.`,
    owned: "لديك هذا الوصول للأبد، لا حاجة للدفع مرة أخرى.",
  },
};

const PLAN_LABEL_I18N: Record<Lang, Record<string, string>> = {
  ru: {},
  en: { month: "30 days", year: "12 months", forever: "forever" },
  ar: { month: "30 يومًا", year: "12 شهرًا", forever: "دائم" },
};
const planLabel = (p: { id: string; label: string }, lang: Lang) =>
  PLAN_LABEL_I18N[lang][p.id] ?? p.label;
/** What the guest hears when a manager decides on their access, in their language. */
export const ACCESS_DECISION = {
  ru: {
    opened: (where: string, until: string) =>
      `✦ <b>Закрытый каталог TRUMP CURVES открыт</b> (${where}) <b>${until}</b>.`,
    open: "Открыть закрытый каталог",
    paid: (where: string, until: string) =>
      `✦ <b>Оплата подтверждена. Закрытый каталог TRUMP CURVES открыт</b> (${where}).\n` +
      `Доступ действует <b>${until}</b>. Всё строго конфиденциально.`,
    transferRejected:
      "Спасибо за обращение. Менеджер не подтвердил этот перевод. Если это ошибка, напишите: /paysupport",
    denied:
      "Спасибо за интерес к закрытому каталогу. Сейчас менеджер не может открыть доступ. " +
      "Оформить его самостоятельно можно здесь: /premium",
  },
  en: {
    opened: (where: string, until: string) =>
      `✦ <b>The TRUMP CURVES private catalogue is open</b> (${where}) <b>${until}</b>.`,
    open: "Open the private catalogue",
    paid: (where: string, until: string) =>
      `✦ <b>Payment confirmed. The TRUMP CURVES private catalogue is open</b> (${where}).\n` +
      `Access is valid <b>${until}</b>. Everything is strictly confidential.`,
    transferRejected:
      "Thank you. A manager did not confirm this transfer. If this is a mistake, write to us: /paysupport",
    denied:
      "Thank you for your interest in the private catalogue. A manager can't open access for you right now. " +
      "You can get it yourself here: /premium",
  },
  ar: {
    opened: (where: string, until: string) =>
      `✦ <b>الكتالوج الخاص لدى TRUMP CURVES مفتوح</b> (${where}) <b>${until}</b>.`,
    open: "افتح الكتالوج الخاص",
    paid: (where: string, until: string) =>
      `✦ <b>تم تأكيد الدفع. الكتالوج الخاص لدى TRUMP CURVES مفتوح</b> (${where}).\n` +
      `الوصول ساري <b>${until}</b>. كل شيء سرّي تمامًا.`,
    transferRejected:
      "شكرًا لك. لم يؤكد المدير هذا التحويل. إن كان ذلك خطأ فاكتب إلينا: /paysupport",
    denied:
      "شكرًا لاهتمامك بالكتالوج الخاص. لا يستطيع المدير فتح الوصول لك الآن. " +
      "يمكنك الحصول عليه بنفسك هنا: /premium",
  },
} satisfies Record<Lang, unknown>;

/** "Access is open forever / until …" to the guest a manager let in, in the guest's language. */
async function tellAccessOpened(
  api: Api,
  userId: number,
  scope: string,
  expiresAt: Date,
  webAppUrl: string,
): Promise<void> {
  const lang = await storedGuestLang(userId);
  const t = ACCESS_DECISION[lang];
  await sendToGuest(
    api,
    userId,
    t.opened(esc(placeLabel(scope, lang)), untilText(expiresAt, lang)),
    {
      parse_mode: "HTML",
      reply_markup: webAppUrl
        ? new InlineKeyboard().webApp(t.open, `${webAppUrl}/premium`)
        : undefined,
    },
  ).catch((e) => console.warn("[club] could not notify member:", (e as Error).message));
}

/** "все города" → "Все города" at the start of a button. */
const capital = (s: string) => s.charAt(0).toLocaleUpperCase("ru-RU") + s.slice(1);

const placeLabel = (scope: string, lang: Lang) =>
  lang === "ru"
    ? scopeLabel(scope)
    : scope === ALL_CITIES
      ? OFFER[lang].allCities
      : cityName(scope, lang);

/** Guest-side texts of the purchase steps (Stars, crypto, manager), per language. */
const PAY = {
  ru: {
    noPlan: "Тариф не найден.",
    noCity: "Город не найден.",
    askPending: "Запрос уже у менеджера. Ответ придёт сюда, повторять не нужно.",
    payOff: "Оплата временно недоступна.",
    promoApplied: (pct: number, stars: number, base: number) =>
      `🎟 Промокод применён: −${pct}%, ${fmtThousands(stars)} ⭐ вместо ${fmtThousands(base)} ⭐.`,
    upsell: (names: string, plan: string, all: number) =>
      `У вас уже открыт ${names}. Доступ сразу ко всем городам (${plan}) ` +
      `стоит ${fmtThousands(all)} ⭐, это выгоднее, чем покупать города по отдельности.`,
    cryptoOff: "Онлайн-оплата криптой сейчас недоступна. Оплатите звёздами или через менеджера.",
    cryptoIntro: (where: string) =>
      `<b>₿ Оплата криптой · ${where}</b>\n` +
      "Нажмите кнопку с суммой. Откроется страница оплаты: USDT, USDC, Bitcoin, Ethereum и другие " +
      "монеты. Доступ откроется сам, как только сеть подтвердит платёж, и бот пришлёт сообщение.",
    billFailed: "Не удалось открыть счёт. Попробуйте ещё раз через минуту.",
    bill: (usd: string, where: string, plan: string) =>
      `Счёт: <b>${usd} $</b> · ${where} · ${plan}.\n` +
      "Монету и сеть выберите на странице оплаты. После подтверждения сети доступ откроется сам.",
    toPay: "Перейти к оплате",
    askSent: "Запрос отправлен менеджеру. Ответ придёт сюда.",
    askFailed: "Не удалось связаться с менеджером. Попробуйте позже.",
  },
  en: {
    noPlan: "Plan not found.",
    noCity: "City not found.",
    askPending:
      "Your request is already with a manager. The answer will come here, no need to repeat it.",
    payOff: "Payment is temporarily unavailable.",
    promoApplied: (pct: number, stars: number, base: number) =>
      `🎟 Promo code applied: −${pct}%, ${fmtThousands(stars)} ⭐ instead of ${fmtThousands(base)} ⭐.`,
    upsell: (names: string, plan: string, all: number) =>
      `You already have ${names}. Access to all cities (${plan}) ` +
      `costs ${fmtThousands(all)} ⭐, which is better value than buying cities one by one.`,
    cryptoOff:
      "Online crypto payment is unavailable right now. Pay with Stars or through a manager.",
    cryptoIntro: (where: string) =>
      `<b>₿ Pay with crypto · ${where}</b>\n` +
      "Tap the button with the amount. A payment page opens: USDT, USDC, Bitcoin, Ethereum and other " +
      "coins. Access opens by itself once the network confirms the payment, and the bot will message you.",
    billFailed: "Couldn't create the invoice. Please try again in a minute.",
    bill: (usd: string, where: string, plan: string) =>
      `Invoice: <b>${usd} $</b> · ${where} · ${plan}.\n` +
      "Choose the coin and network on the payment page. Access opens by itself once the network confirms.",
    toPay: "Go to payment",
    askSent: "Your request has been sent to a manager. The answer will come here.",
    askFailed: "Couldn't reach a manager. Please try again later.",
  },
  ar: {
    noPlan: "الباقة غير موجودة.",
    noCity: "المدينة غير موجودة.",
    askPending: "طلبك لدى المدير بالفعل. سيصلك الرد هنا، لا داعي للتكرار.",
    payOff: "الدفع غير متاح مؤقتًا.",
    promoApplied: (pct: number, stars: number, base: number) =>
      `🎟 تم تطبيق رمز الخصم: ‎−${pct}%‎، ${fmtThousands(stars)} ⭐ بدلًا من ${fmtThousands(base)} ⭐.`,
    upsell: (names: string, plan: string, all: number) =>
      `لديك وصول إلى ${names}. الوصول إلى كل المدن (${plan}) ` +
      `يكلف ${fmtThousands(all)} ⭐، وهذا أوفر من شراء المدن كلٌّ على حدة.`,
    cryptoOff: "الدفع بالعملات المشفرة عبر الإنترنت غير متاح الآن. ادفع بالنجوم أو عبر المدير.",
    cryptoIntro: (where: string) =>
      `<b>₿ الدفع بالعملات المشفرة · ${where}</b>\n` +
      "اضغط على الزر الذي يحمل المبلغ. ستفتح صفحة الدفع: USDT وUSDC وBitcoin وEthereum وعملات أخرى. " +
      "يُفتح الوصول تلقائيًا بمجرد أن تؤكد الشبكة الدفع، وسيرسل لك البوت رسالة.",
    billFailed: "تعذّر إنشاء الفاتورة. حاول مرة أخرى بعد دقيقة.",
    bill: (usd: string, where: string, plan: string) =>
      `الفاتورة: <b>${usd} $</b> · ${where} · ${plan}.\n` +
      "اختر العملة والشبكة في صفحة الدفع. يُفتح الوصول تلقائيًا بعد تأكيد الشبكة.",
    toPay: "الانتقال إلى الدفع",
    askSent: "أُرسل طلبك إلى المدير. سيصلك الرد هنا.",
    askFailed: "تعذّر الوصول إلى المدير. حاول لاحقًا.",
  },
} satisfies Record<Lang, Record<string, unknown>>;

/** What the bot tells a guest on its own or when a step fails, per language. */
const LIFE = {
  ru: {
    soon: (where: string, date: string) =>
      `⏳ Доступ к закрытому каталогу (${where}) заканчивается <b>${date}</b>.\n` +
      "Откройте его навсегда: один платёж, и продлевать больше не придётся.",
    ended: (where: string) =>
      `🔒 Доступ к закрытому каталогу (${where}) закончился.\n` +
      "Откройте его навсегда, чтобы снова видеть закрытые анкеты: один платёж, без продлений.",
    winback: (where: string) =>
      `✨ С тех пор как закончился ваш доступ (${where}), в закрытом каталоге ` +
      "появились новые анкеты.\nОткройте доступ навсегда, чтобы их увидеть.",
    renew: (plan: string, stars: number) => `Доступ ${plan} · ${fmtThousands(stars)} ⭐`,
    allAtOnce: "Все города сразу",
    payStars: "⭐ Оплатить звёздами",
    viaManager: "🔑 Через менеджера",
    abandoned: (where: string) =>
      `Оплата доступа к закрытому каталогу (${where}) не завершилась.\n` +
      "Если звёзд не хватило или что-то пошло не так, можно оплатить другим способом " +
      "или получить доступ через менеджера. Анкеты откроются сразу после оплаты.",
    unpaid:
      "⏳ Ваша заявка на закрытый каталог ещё ждёт оплаты. Напоминаем сумму и реквизиты. " +
      "Если есть вопрос или передумали, просто напишите сюда.\n\n",
    lapsed: (code: string, where: string, plan: string) =>
      `Заявка ${code} на закрытый каталог (${where}, ${plan}) закрылась: оплата по ней не поступила.\n` +
      "Если вы уже перевели деньги, пришлите квитанцию сюда или напишите /paysupport, " +
      "менеджер проверит. Оформить доступ заново можно кнопкой ниже.",
    payOnline: "⚡ Оплатить онлайн, доступ откроется сам",
    orStars: "⭐ Или оплатить звёздами сразу",
    methodOff: "Этот способ сейчас недоступен. Оплатите звёздами или через менеджера.",
    paidLater: "Оплата получена. Менеджер откроет доступ лично в ближайшее время.",
    partLater: "Платёж получен. Менеджер свяжется с вами в ближайшее время.",
    stale: "Этот счёт устарел. Откройте закрытый каталог заново.",
    payOff: "Оплата временно недоступна. Попробуйте позже.",
    wrongSum: "Неверная сумма.",
    otherAccount: "Этот счёт выписан на другой аккаунт.",
    partPaid: "Этот платёж уже получен. Оплатите следующий счёт.",
    priceChanged: "Цена изменилась. Откройте закрытый каталог заново, чтобы увидеть новую.",
    promoOff: "Промокоды сейчас недоступны.",
    promoHow: "Отправьте промокод так: /promo КОД",
    promoExpired: "Срок действия этого промокода закончился.",
    promoExhausted: "Этот промокод уже использован максимальное число раз.",
    promoUsed: "Вы уже воспользовались этим промокодом: скидка по нему действует один раз.",
    promoUnknown: "Такого промокода нет. Проверьте написание.",
    promoOn: (pct: number) =>
      `🎟 Промокод активирован: −${pct}% на оплату доступа звёздами. ` +
      "Скидка применится к следующей оплате в течение недели.",
  },
  en: {
    soon: (where: string, date: string) =>
      `⏳ Your private catalogue access (${where}) ends on <b>${date}</b>.\n` +
      "Make it permanent: one payment, and you never need to renew again.",
    ended: (where: string) =>
      `🔒 Your private catalogue access (${where}) has ended.\n` +
      "Open it forever to see the private profiles again: one payment, no renewals.",
    winback: (where: string) =>
      `✨ Since your access (${where}) ended, new profiles have been added to the private catalogue.\n` +
      "Open access forever to see them.",
    renew: (plan: string, stars: number) => `Access ${plan} · ${fmtThousands(stars)} ⭐`,
    allAtOnce: "All cities at once",
    payStars: "⭐ Pay with Stars",
    viaManager: "🔑 Through a manager",
    abandoned: (where: string) =>
      `Your payment for private catalogue access (${where}) wasn't completed.\n` +
      "If you ran short of Stars or something went wrong, you can pay another way " +
      "or get access through a manager. The profiles open right after payment.",
    unpaid:
      "⏳ Your private catalogue request is still waiting for payment. Here are the amount and details again. " +
      "If you have a question or changed your mind, just write here.\n\n",
    lapsed: (code: string, where: string, plan: string) =>
      `Request ${code} for the private catalogue (${where}, ${plan}) has closed: no payment arrived.\n` +
      "If you have already sent the money, send the receipt here or write /paysupport " +
      "and a manager will check. You can start again with the buttons below.",
    payOnline: "⚡ Pay online, access opens by itself",
    orStars: "⭐ Or pay with Stars right away",
    methodOff: "This method is unavailable right now. Pay with Stars or through a manager.",
    paidLater: "Payment received. A manager will open your access personally very soon.",
    partLater: "Payment received. A manager will contact you very soon.",
    stale: "This invoice is out of date. Open the private catalogue again.",
    payOff: "Payment is temporarily unavailable. Please try again later.",
    wrongSum: "Wrong amount.",
    otherAccount: "This invoice was issued to another account.",
    partPaid: "This payment has already been received. Please pay the next invoice.",
    priceChanged: "The price has changed. Open the private catalogue again to see the new one.",
    promoOff: "Promo codes are unavailable right now.",
    promoHow: "Send your promo code like this: /promo CODE",
    promoExpired: "This promo code has expired.",
    promoExhausted: "This promo code has reached its usage limit.",
    promoUsed: "You've already used this promo code: its discount applies once.",
    promoUnknown: "There's no such promo code. Please check the spelling.",
    promoOn: (pct: number) =>
      `🎟 Promo code activated: −${pct}% on access paid with Stars. ` +
      "The discount applies to your next payment within a week.",
  },
  ar: {
    soon: (where: string, date: string) =>
      `⏳ ينتهي وصولك إلى الكتالوج الخاص (${where}) في <b>${date}</b>.\n` +
      "اجعله دائمًا: دفعة واحدة ولن تحتاج إلى التجديد بعد الآن.",
    ended: (where: string) =>
      `🔒 انتهى وصولك إلى الكتالوج الخاص (${where}).\n` +
      "افتحه للأبد لترى الملفات الخاصة من جديد: دفعة واحدة بلا تجديد.",
    winback: (where: string) =>
      `✨ منذ انتهاء وصولك (${where}) أُضيفت إلى الكتالوج الخاص ملفات جديدة.\n` +
      "افتح الوصول الدائم لتراها.",
    renew: (plan: string, stars: number) => `وصول ${plan} · ${fmtThousands(stars)} ⭐`,
    allAtOnce: "كل المدن دفعة واحدة",
    payStars: "⭐ ادفع بالنجوم",
    viaManager: "🔑 عبر المدير",
    abandoned: (where: string) =>
      `لم يكتمل دفع الوصول إلى الكتالوج الخاص (${where}).\n` +
      "إذا لم تكفِ النجوم أو حدث خطأ ما، يمكنك الدفع بطريقة أخرى " +
      "أو الحصول على الوصول عبر المدير. تُفتح الملفات فور الدفع.",
    unpaid:
      "⏳ طلبك للكتالوج الخاص ما زال بانتظار الدفع. نذكّرك بالمبلغ وبيانات التحويل. " +
      "إن كان لديك سؤال أو غيّرت رأيك فاكتب هنا فقط.\n\n",
    lapsed: (code: string, where: string, plan: string) =>
      `أُغلق الطلب ${code} للكتالوج الخاص (${where}، ${plan}): لم يصل الدفع.\n` +
      "إذا كنت قد حوّلت المال بالفعل فأرسل الإيصال هنا أو اكتب /paysupport " +
      "وسيتحقق المدير. يمكنك البدء من جديد بالأزرار أدناه.",
    payOnline: "⚡ ادفع عبر الإنترنت، يُفتح الوصول تلقائيًا",
    orStars: "⭐ أو ادفع بالنجوم فورًا",
    methodOff: "هذه الطريقة غير متاحة الآن. ادفع بالنجوم أو عبر المدير.",
    paidLater: "تم استلام الدفع. سيفتح لك المدير الوصول شخصيًا قريبًا جدًا.",
    partLater: "تم استلام الدفعة. سيتواصل معك المدير قريبًا جدًا.",
    stale: "هذه الفاتورة قديمة. افتح الكتالوج الخاص من جديد.",
    payOff: "الدفع غير متاح مؤقتًا. حاول لاحقًا.",
    wrongSum: "المبلغ غير صحيح.",
    otherAccount: "هذه الفاتورة صادرة لحساب آخر.",
    partPaid: "تم استلام هذه الدفعة بالفعل. ادفع الفاتورة التالية.",
    priceChanged: "تغيّر السعر. افتح الكتالوج الخاص من جديد لترى السعر الجديد.",
    promoOff: "رموز الخصم غير متاحة الآن.",
    promoHow: "أرسل رمز الخصم هكذا: /promo الرمز",
    promoExpired: "انتهت صلاحية رمز الخصم هذا.",
    promoExhausted: "استُخدم رمز الخصم هذا الحد الأقصى من المرات.",
    promoUsed: "لقد استخدمت رمز الخصم هذا بالفعل: خصمه يسري مرة واحدة.",
    promoUnknown: "لا يوجد رمز خصم كهذا. تحقّق من كتابته.",
    promoOn: (pct: number) =>
      `🎟 فُعّل رمز الخصم: ‎−${pct}%‎ على الوصول المدفوع بالنجوم. ` +
      "يُطبَّق الخصم على دفعتك التالية خلال أسبوع.",
  },
} satisfies Record<Lang, Record<string, unknown>>;

export const lifeText = (lang: Lang) => LIFE[lang];

async function clubText(userId: number | undefined, lang: Lang = "ru"): Promise<string> {
  const o = OFFER[lang];
  const prices = await clubPrices();
  const lines = [o.title, o.about, ""];
  const promo = userId ? await activeDiscount(userId) : null;
  if (promo) {
    lines.push(o.promo(esc(promo.code), promo.pct), "");
  }
  if (userId && dbAvailable()) {
    const grants = await getAccess(userId);
    if (grants.length) {
      const mine = grants.map(
        (g) => `${placeLabel(g.scope, lang)} ${untilText(g.expiresAt, lang)}`,
      );
      lines.push(o.yours(esc(mine.join(", "))));
    }
  }
  if (await ownsForever(userId, ALL_CITIES)) {
    lines.push("", o.ownedAll);
    return lines.join("\n");
  }
  if (lines[lines.length - 1] !== "") lines.push("");
  const firstCity = (await clubCities())[0]?.slug ?? ALL_CITIES;
  const all = await payOptions(ALL_CITIES);
  const city = await payOptions(firstCity);
  // One price per coverage, in the likeliest currency: every payment method
  // comes with its exact amount one tap further, on the buttons.
  lines.push(`💎 <b>${o.all}</b>: ${esc(o.from(leadPrice(all, prices.all.forever)))}`);
  lines.push(`🏙 <b>${o.one}</b>: ${esc(o.from(leadPrice(city, prices.city.forever)))}`);
  lines.push("", o.pickScope);
  return lines.join("\n");
}

/** The all-cities screen: its price and every way to pay for it. */
async function allText(lang: Lang = "ru", userId?: number): Promise<string> {
  const o = OFFER[lang];
  if (await ownsForever(userId, ALL_CITIES)) {
    return `${o.title.replace("</b>", ` · ${esc(placeLabel(ALL_CITIES, lang))}</b>`)}\n${o.ownedAll}`;
  }
  const prices = await clubPrices();
  const opts = await payOptions(ALL_CITIES);
  return (
    `${o.title.replace("</b>", ` · ${esc(placeLabel(ALL_CITIES, lang))}</b>`)}\n` +
    `${o.allAbout}\n\n` +
    `💎 ${esc(o.from(leadPrice(opts, prices.all.forever)))}\n\n${nextNote(opts, lang)}`
  );
}

async function allKeyboard(lang: Lang = "ru", userId?: number): Promise<InlineKeyboard> {
  const o = OFFER[lang];
  const kb = new InlineKeyboard();
  if (await ownsForever(userId, ALL_CITIES)) return kb.text(o.backHome, "club:home");
  await addPayButtons(
    kb,
    ALL_CITIES,
    lang,
    (p, stars) => `${planLabel(p, lang)} · ${fmtThousands(stars)} ⭐`,
  );
  kb.text(o.viaManagerShort, "club:ask:all").row();
  return kb.text(o.backHome, "club:home");
}

/** Plans with dollar prices for automatic crypto payment; null when it is off or unpriced. */
/** Coins a manager can take by transfer; "crypto" is the older catch-all. */
const MANUAL_COINS: ManualPaymentMethod[] = ["usdt", "usdc", "btc", "eth", "crypto"];

/**
 * How a guest can pay for a scope. Crypto and roubles come first; Telegram
 * Stars is the fallback, always there.
 */
type PayOptions = {
  scope: AccessScope;
  /** Dollar prices for automatic crypto payment (the provider's page), per plan. */
  cryptoUsd: Record<string, number>;
  /** Transfer amounts per method and plan, only where details and a price are set. */
  manual: Partial<Record<ManualPaymentMethod, Partial<Record<ClubPlanId, string>>>>;
};

async function payOptions(scope: AccessScope): Promise<PayOptions> {
  const tierKey = scope === ALL_CITIES ? "all" : "city";
  const options = await manualClubOptions();
  const manual: PayOptions["manual"] = {};
  for (const m of MANUAL_PAYMENT_METHODS) {
    for (const p of CLUB_PLANS) {
      const amount = options[m]?.[tierKey]?.[p.id];
      if (amount) (manual[m] ??= {})[p.id] = amount;
    }
  }
  const cryptoUsd = cryptoPayEnabled() ? await cryptoPrices(scope).catch(() => ({})) : {};
  return { scope, cryptoUsd, manual };
}

const hasAutoCrypto = (o: PayOptions) => Object.keys(o.cryptoUsd).length > 0;
const manualCoins = (o: PayOptions) => MANUAL_COINS.filter((m) => o.manual[m]);
const hasCrypto = (o: PayOptions) => hasAutoCrypto(o) || manualCoins(o).length > 0;
const hasRub = (o: PayOptions) => !!o.manual.rub;

/** The price of access forever in the guest's likeliest currency: roubles, then crypto, then Stars. */
function leadPrice(opts: PayOptions, stars: number): string {
  const id = FOREVER_PLAN.id;
  const usd = opts.cryptoUsd[id];
  const coin = manualCoins(opts)
    .map((m) => opts.manual[m]?.[id])
    .find(Boolean);
  return (
    opts.manual.rub?.[id] ?? (usd ? `${fmtThousands(usd)} $` : coin) ?? `${fmtThousands(stars)} ⭐`
  );
}

/** Where the terms and prices are: on the payment screens, or right on the Stars buttons. */
function nextNote(opts: PayOptions, lang: Lang): string {
  const o = OFFER[lang];
  return hasCrypto(opts) || hasRub(opts) ? o.next : o.nextStars;
}

/** Ways to pay for a scope, crypto and roubles first; Stars buttons directly when they're all there is. */
async function addPayButtons(
  kb: InlineKeyboard,
  scope: AccessScope,
  lang: Lang,
  label: (plan: ClubPlan, stars: number) => string,
): Promise<void> {
  const o = OFFER[lang];
  const opts = await payOptions(scope);
  if (hasAutoCrypto(opts)) kb.text(o.crypto, `club:cry:${scope}`).row();
  else if (manualCoins(opts).length) kb.text(o.crypto, `club:man:coin:${scope}`).row();
  if (hasRub(opts)) kb.text(o.rub, `club:man:rub:${scope}`).row();
  if (hasCrypto(opts) || hasRub(opts)) {
    kb.text(o.stars, `club:stars:${scope}`).row();
    return;
  }
  const prices = await clubPrices();
  for (const p of CLUB_PLANS)
    kb.text(label(p, priceFor(prices, p, scope)), `club:buy:${p.id}:${scope}`).row();
}

async function cryptoKeyboard(scope: string, lang: Lang = "ru"): Promise<InlineKeyboard | null> {
  const prices = await cryptoPrices(scope);
  const plans = CLUB_PLANS.filter((p) => prices[p.id]);
  if (!plans.length) return null;
  const kb = new InlineKeyboard();
  for (const p of plans) {
    kb.text(
      `${capital(placeLabel(scope, lang))} · ${planLabel(p, lang)} · ${fmtThousands(prices[p.id])} $`,
      `club:crypay:${p.id}:${scope}`,
    ).row();
  }
  if (scope === ALL_CITIES) {
    const city = (await cryptoPrices(CITIES[0]?.slug ?? ALL_CITIES))[FOREVER_PLAN.id];
    if (city) kb.text(`${OFFER[lang].oneBtn(`${fmtThousands(city)} $`)} ›`, "club:cities").row();
  }
  return kb;
}

async function clubKeyboard(
  webAppUrl: string,
  lang: Lang = "ru",
  userId?: number,
): Promise<InlineKeyboard> {
  const o = OFFER[lang];
  const kb = new InlineKeyboard();
  const openUrl = `${webAppUrl}/premium${lang === "ru" ? "" : `?lang=${lang}`}`;
  if (await ownsForever(userId, ALL_CITIES)) {
    // Nothing left to sell: the catalogue itself and a gift for a friend.
    if (webAppUrl) kb.webApp(o.open, openUrl).row();
    return kb.text(o.gift, "gift:home");
  }
  // Two prices, two buttons: the guest picks the coverage first, then how to pay.
  const prices = await clubPrices();
  const all = leadPrice(await payOptions(ALL_CITIES), prices.all.forever);
  const city = leadPrice(await payOptions(CITIES[0]?.slug ?? ALL_CITIES), prices.city.forever);
  kb.text(o.allBtn(all), "club:scope:all").row();
  kb.text(o.oneBtn(city), "club:cities").row();
  kb.text(o.viaManager, "club:ask:all").row();
  kb.text(o.gift, "gift:home").row();
  if (webAppUrl) kb.webApp(o.open, openUrl);
  return kb;
}

/** Cities that have closed-catalogue profiles: access to an empty city is
 *  nothing to sell. With none at all (or the base unreachable) every city. */
async function clubCities(): Promise<typeof CITIES> {
  try {
    if (!dbAvailable()) return CITIES;
    const slugs = new Set<string>();
    for (const p of await listPrivateProfiles()) {
      const locations = p.locations?.map((l) => l.city_slug).filter(Boolean) ?? [];
      for (const slug of locations.length ? locations : [p.city_slug]) if (slug) slugs.add(slug);
    }
    const live = CITIES.filter((c) => slugs.has(c.slug));
    return live.length ? live : CITIES;
  } catch {
    return CITIES;
  }
}

function citiesKeyboard(cities: typeof CITIES, lang: Lang = "ru"): InlineKeyboard {
  const kb = new InlineKeyboard();
  cities.forEach((c, i) => {
    kb.text(cityName(c.slug, lang), `club:city:${c.slug}`);
    if (i % 2 === 1) kb.row();
  });
  return kb.row().text(OFFER[lang].backHome, "club:home");
}

async function cityKeyboard(
  slug: string,
  lang: Lang = "ru",
  userId?: number,
): Promise<InlineKeyboard> {
  const o = OFFER[lang];
  const kb = new InlineKeyboard();
  if (await ownsForever(userId, slug)) return kb.text(o.otherCity, "club:cities");
  await addPayButtons(
    kb,
    slug,
    lang,
    (p, stars) => `${planLabel(p, lang)} · ${fmtThousands(stars)} ⭐`,
  );
  kb.text(o.viaManagerShort, `club:ask:${slug}`).row();
  return kb.text(o.otherCity, "club:cities");
}

async function cityText(slug: string, lang: Lang = "ru", userId?: number): Promise<string> {
  const o = OFFER[lang];
  if (await ownsForever(userId, slug)) {
    return (
      `${o.title.replace("</b>", ` · ${esc(placeLabel(slug, lang))}</b>`)}\n` +
      o.ownedCity(esc(placeLabel(slug, lang)))
    );
  }
  const prices = await clubPrices();
  const opts = await payOptions(slug);
  return (
    `${o.title.replace("</b>", ` · ${esc(placeLabel(slug, lang))}</b>`)}\n` +
    `${o.cityAbout}\n\n` +
    `💎 ${esc(o.from(leadPrice(opts, prices.city.forever)))}\n\n${nextNote(opts, lang)}`
  );
}

async function statsText(): Promise<string> {
  if (!dbAvailable()) return "БД не подключена: оплаты закрытого каталога не сохраняются.";
  const s = await getClubStats();
  const f = await getClubFunnel();
  const started = f.checkouts + f.manualOrders;
  const funnel = [
    "<b>Воронка за 30 дней</b> (люди)",
    `Открыли оплату звёздами: ${f.checkouts} · запросили реквизиты: ${f.manualOrders}`,
    `Оплатили: ${f.buyers} (звёзды ${f.paidStars}, крипта онлайн ${f.paidCrypto}, через менеджера ${f.paidManual})`,
    started > 0 ? `Конверсия в оплату: ${Math.round((f.buyers / started) * 100)}%` : "",
    f.abandonedNudged ? `Напомнили о брошенной оплате: ${f.abandonedNudged}` : "",
  ].filter(Boolean);
  const recent = s.recent.map(
    (r) =>
      `${r.status === "refunded" ? "↩︎" : "✓"} ${formatDate(r.created_at)} · ` +
      `${r.tg_username ? "@" + esc(r.tg_username) : r.tg_user_id} · ` +
      `${esc(scopeLabel(r.scope))} · ${PLAN_LABEL[r.plan] ?? esc(r.plan)} · ${r.provider === "stars" ? `${r.stars} ⭐` : esc(r.amount ?? "крипта")}\n` +
      `<code>${esc(r.charge_id)}</code>`,
  );
  const manualRecent = s.manualRecent.map(
    (r) =>
      `${r.status === "paid" ? "✅" : r.status === "pending" ? "⏳" : "✖"} ${formatDate(r.createdAt)} · ` +
      `${r.username ? "@" + esc(r.username) : r.userId} · ${esc(scopeLabel(r.scope))} · ` +
      `${PLAN_LABEL[r.plan.id] ?? esc(r.plan.label)} · ${r.amount} (${r.method})`,
  );
  return [
    "<b>🔒 Закрытый каталог: оплаты</b>",
    `С открытым доступом: ${s.activeMembers}`,
    `Оплат: ${s.payments}, получено: ${s.paidStars} ⭐`,
    `Ручных оплат подтверждено: ${s.manualPayments} · ожидают: ${s.manualPending}`,
    "",
    ...funnel,
    "",
    recent.length ? "<b>Последние оплаты</b>\n" + recent.join("\n") : "Оплат пока нет.",
    manualRecent.length ? "\n<b>Последние ручные оплаты</b>\n" + manualRecent.join("\n") : "",
    "",
    "Цена навсегда в звёздах: все города /set club_price_forever 12000 · один город /set club_price_city_forever 7000",
    "Возврат: /refund &lt;код оплаты&gt;",
    "Выдать доступ: /grant &lt;id&gt; &lt;дней|навсегда&gt; [город|all] · закрыть: /revoke &lt;id&gt; [город|all]",
    "Кто с доступом: /members",
  ].join("\n");
}

function manualOrderText(order: Awaited<ReturnType<typeof listManualOrders>>[number]): string {
  return [
    "💳 <b>Ожидающая ручная оплата</b>",
    `От: ${order.username ? "@" + esc(order.username) : "гость"} (<code>${order.userId}</code>)`,
    `Способ: <b>${esc(MANUAL_METHOD_LABEL[order.method])}</b> · ${esc(order.amount)}`,
    `Доступ: ${esc(scopeLabel(order.scope))} · ${esc(order.plan.label)}`,
    `Заявка: <code>${esc(order.id)}</code> · истекает ${formatDate(order.expiresAt)}`,
    "",
    "Проверьте перевод/чек в сообщениях пользователя, затем подтвердите или отклоните заявку.",
  ].join("\n");
}

/** Parse "moscow", "Москва", "all", "все" into a scope; undefined when unknown. */
function parseScopeArg(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "all" || v === "все" || v === "всё") return ALL_CITIES;
  const city = CITIES.find((c) => c.slug === v || c.ru.toLowerCase() === v);
  return city?.slug;
}

/**
 * The closed-catalogue offer, also used by the deep links t.me/<bot>?start=premium
 * (all cities) and ?start=premium_<city slug> (straight to that city's prices).
 */
export async function sendClubOffer(
  ctx: Context,
  webAppUrl: string,
  scope?: string,
): Promise<void> {
  const lang = guestLocale(ctx.from?.language_code);
  if (scope && scope !== ALL_CITIES && isValidScope(scope)) {
    await ctx.reply(await cityText(scope, lang, ctx.from?.id), {
      parse_mode: "HTML",
      reply_markup: await cityKeyboard(scope, lang, ctx.from?.id),
    });
    return;
  }
  await ctx.reply(await clubText(ctx.from?.id, lang), {
    parse_mode: "HTML",
    reply_markup: await clubKeyboard(webAppUrl, lang, ctx.from?.id),
  });
}

/** Activate a guest's code and show the closed catalogue offer with the new prices. */
export async function applyPromo(ctx: Context, webAppUrl: string, code: string): Promise<void> {
  if (!ctx.from) return;
  const t = LIFE[guestLocale(ctx.from.language_code)];
  const res = await claimPromo(ctx.from.id, code);
  if (!res.ok) {
    await ctx.reply(
      res.reason === "expired"
        ? t.promoExpired
        : res.reason === "exhausted"
          ? t.promoExhausted
          : res.reason === "used"
            ? t.promoUsed
            : t.promoUnknown,
    );
    return;
  }
  await ctx.reply(t.promoOn(res.pct));
  await sendClubOffer(ctx, webAppUrl);
}

async function renewKeyboard(
  scope: string,
  webAppUrl: string,
  stillOpen: boolean,
  lang: Lang = "ru",
): Promise<InlineKeyboard> {
  const t = LIFE[lang];
  const kb = new InlineKeyboard();
  await addPayButtons(kb, scope, lang, (p, stars) => t.renew(planLabel(p, lang), stars));
  if (scope !== ALL_CITIES) kb.text(t.allAtOnce, "club:home").row();
  if (webAppUrl && stillOpen) kb.webApp(OFFER[lang].open, `${webAppUrl}/premium`);
  return kb;
}

/** Closed profiles published in this scope after `since`. */
async function newClosedSince(scope: string, since: Date): Promise<number> {
  try {
    const all = await listPrivateProfiles();
    return all.filter((p) => {
      if (new Date(p.created_at).getTime() <= since.getTime()) return false;
      if (scope === ALL_CITIES) return true;
      const cities = (p.locations?.map((l) => l.city_slug) ?? []).concat(p.city_slug ?? []);
      return cities.includes(scope);
    }).length;
  } catch {
    return 0;
  }
}

export async function sendReminder(api: Api, r: Reminder, webAppUrl: string): Promise<void> {
  // A user who also holds a longer grant that covers this scope needs no nudge.
  const covered = (await getAccess(r.userId)).some(
    (g) =>
      (g.scope === ALL_CITIES || g.scope === r.scope) &&
      new Date(g.expiresAt).getTime() > r.expiresAt.getTime() + 60_000,
  );
  if (covered) return;
  const lang = await storedGuestLang(r.userId);
  const t = LIFE[lang];
  const where = esc(placeLabel(r.scope, lang));
  if (r.kind === "winback") {
    // Only with a real reason to come back: closed profiles added since the access ended.
    const fresh = await newClosedSince(r.scope, r.expiresAt);
    if (fresh === 0) return;
    await sendToGuest(api, r.userId, t.winback(where), {
      parse_mode: "HTML",
      reply_markup: await renewKeyboard(r.scope, webAppUrl, false, lang),
    });
    return;
  }
  const text = r.kind === "soon" ? t.soon(where, formatDate(r.expiresAt)) : t.ended(where);
  await sendToGuest(api, r.userId, text, {
    parse_mode: "HTML",
    reply_markup: await renewKeyboard(r.scope, webAppUrl, r.kind === "soon", lang),
  });
}

function abandonedText(scope: string, lang: Lang = "ru"): string {
  return LIFE[lang].abandoned(esc(placeLabel(scope, lang)));
}

/** Crypto and roubles first, then this plan in Stars again, then a manager. */
async function abandonedKeyboard(
  planId: string,
  scope: string,
  lang: Lang = "ru",
): Promise<InlineKeyboard> {
  const opts = await payOptions(scope);
  const kb = new InlineKeyboard();
  const o = OFFER[lang];
  if (hasAutoCrypto(opts)) kb.text(o.crypto, `club:cry:${scope}`).row();
  else if (manualCoins(opts).length) kb.text(o.crypto, `club:man:coin:${scope}`).row();
  if (hasRub(opts)) kb.text(o.rub, `club:man:rub:${scope}`).row();
  kb.text(LIFE[lang].payStars, `club:buy:${planId}:${scope}`).row();
  return kb.text(LIFE[lang].viaManager, `club:ask:${scope}`);
}

let reminderTimer: ReturnType<typeof setInterval> | null = null;

/** Hourly sweep: "ends soon" three days ahead and "ended" once, with renew buttons. */
export function startClubReminders(api: Api, webAppUrl: string): void {
  if (reminderTimer || !dbAvailable()) return;
  const sweep = async () => {
    // Guests are not woken at night: due reminders wait for the next daytime
    // sweep ("ended" stays due for two days, so none is lost).
    if (!guestHoursNow()) return;
    try {
      for (const r of await takeDueReminders()) {
        await sendReminder(api, r, webAppUrl).catch((e) =>
          console.warn("[club] reminder not delivered:", (e as Error).message),
        );
      }
      // A guest who asked for payment details and went quiet gets them once more.
      for (const order of await takeUnpaidOrders()) {
        const lang = await storedGuestLang(order.userId);
        const sent = await sendOrderToGuest(api, order, LIFE[lang].unpaid, lang);
        if (sent) {
          await logClubHistory(
            { id: order.userId, username: order.username ?? undefined },
            "club_bill",
            `Напоминание об оплате: ${scopeLabel(order.scope)} · ${order.plan.label}, ${order.amount} (${orderCode(order.id)})`,
            "бот",
          );
        }
      }
      // An unpaid order lapsed: tell the guest once, with a way to start again.
      for (const order of await takeLapsedOrders()) {
        const lang = await storedGuestLang(order.userId);
        const t = LIFE[lang];
        await sendToGuest(
          api,
          order.userId,
          t.lapsed(
            orderCode(order.id),
            esc(placeLabel(order.scope, lang)),
            esc(planLabel(order.plan, lang)),
          ),
          {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard()
              .text(t.payStars, `club:buy:${order.plan.id}:${order.scope}`)
              .row()
              .text(t.viaManager, `club:ask:${order.scope}`),
          },
        ).catch((e) => console.warn("[club] lapse notice not delivered:", (e as Error).message));
      }
      // An invoice opened and left unpaid: once, offer the other ways to pay.
      for (const c of await takeAbandonedCheckouts()) {
        const lang = await storedGuestLang(c.userId);
        await sendToGuest(api, c.userId, abandonedText(c.scope, lang), {
          parse_mode: "HTML",
          reply_markup: await abandonedKeyboard(c.plan.id, c.scope, lang),
        }).catch((e) => console.warn("[club] checkout nudge not delivered:", (e as Error).message));
      }
    } catch (e) {
      console.error("[club] reminder sweep failed:", e);
    }
  };
  setTimeout(sweep, 60_000).unref?.();
  reminderTimer = setInterval(sweep, 60 * 60_000);
  reminderTimer.unref?.();
  // A guest who paid and sent a receipt is waiting: managers hear about it again
  // after RECEIPT_WAIT_MIN, at any hour, with the approve/decline buttons.
  const receipts = async () => {
    try {
      for (const order of await takeUncheckedReceipts()) {
        await notifyAdmins(
          [
            `⏰ <b>Квитанция ждёт проверки больше ${RECEIPT_WAIT_MIN} минут</b>`,
            `От: ${order.username ? "@" + esc(order.username) : "гость"} (<code>${order.userId}</code>)`,
            `${esc(MANUAL_METHOD_LABEL[order.method])} · ${esc(order.amount)} · ` +
              `${esc(scopeLabel(order.scope))} · ${esc(order.plan.label)} (${orderCode(order.id)})`,
            "",
            "Клиент уже оплатил и ждёт доступ. Проверьте перевод и нажмите кнопку.",
          ].join("\n"),
          manualOrderKeyboard(order.id),
        );
      }
    } catch (e) {
      console.error("[club] receipt reminder sweep failed:", e);
    }
  };
  setInterval(receipts, 10 * 60_000).unref?.();
  // The owner's morning summary at 10:00 agency time, once a day (survives restarts).
  const digest = async () => {
    try {
      if (agencyHour() !== 10) return;
      // Claimed atomically and keyed by the agency's date, like the hour check.
      if (!(await claimSetting("club_digest_day", todayKey()))) return;
      const text = clubDigestText(await getClubDigest());
      if (text) await notifyAdmins(text);
    } catch (e) {
      console.error("[club] morning summary failed:", e);
    }
  };
  setInterval(digest, 15 * 60_000).unref?.();
}

function who(from: { username?: string; first_name?: string; id: number }): string {
  return from.username ? "@" + from.username : from.first_name || String(from.id);
}

/** Every configured method × plan for this city and for all cities; null when nothing is set up. */
/**
 * Step 1 lists the configured methods; step 2 (with `method`) lists that
 * method's prices for this city and for all cities. Null when nothing is set up.
 */
async function billKeyboard(
  userId: number,
  scope: string,
  method?: ManualPaymentMethod,
): Promise<InlineKeyboard | null> {
  const options = await manualClubOptions();
  const scopes = scope === ALL_CITIES ? [ALL_CITIES] : [scope, ALL_CITIES];
  // Asked for all cities, the guest may still take one: the city is picked next.
  const anyCity = (m: ManualPaymentMethod) =>
    scope === ALL_CITIES ? (options[m].city[FOREVER_PLAN.id] ?? null) : null;
  const priced = (m: ManualPaymentMethod) =>
    scopes
      .flatMap((sc) =>
        CLUB_PLANS.map((p) => ({
          sc,
          p,
          amount: options[m][sc === ALL_CITIES ? "all" : "city"][p.id],
        })),
      )
      .filter((o) => o.amount);
  const kb = new InlineKeyboard();
  if (!method) {
    const methods = MANUAL_PAYMENT_METHODS.filter((m) => priced(m).length > 0 || anyCity(m));
    if (!methods.length) return null;
    methods.forEach((m, i) => {
      kb.text(MANUAL_METHOD_LABEL[m], `club:billm:${userId}:${m}:${scope}`);
      if (i % 2 === 1) kb.row();
    });
    return kb.row().text("« Назад", `club:billx:${userId}:${scope}`);
  }
  const rows = priced(method);
  const city = anyCity(method);
  if (!rows.length && !city) return null;
  for (const { sc, p, amount } of rows) {
    kb.text(
      `${scopeLabel(sc)} · ${p.label} · ${amount}`,
      `club:billp:${userId}:${method}:${p.id}:${sc}`,
    ).row();
  }
  if (city) {
    kb.text(
      `🏙 Один город · ${FOREVER_PLAN.label} · ${city} ›`,
      `club:billc:${userId}:${method}`,
    ).row();
  }
  return kb.text("« Способ оплаты", `club:bill:${userId}:${scope}`);
}

/** The manager picks which one city the bill is for. */
function billCityKeyboard(userId: number, method: ManualPaymentMethod): InlineKeyboard {
  const kb = new InlineKeyboard();
  CITIES.forEach((c, i) => {
    kb.text(c.ru, `club:billp:${userId}:${method}:${FOREVER_PLAN.id}:${c.slug}`);
    if (i % 2 === 1) kb.row();
  });
  return kb.row().text("« Назад", `club:billm:${userId}:${method}:${ALL_CITIES}`);
}

const MANUAL_START_FALLBACK = {
  ru: (id: string) =>
    [
      "💳 <b>Заявка на ручную оплату</b>",
      `Код заявки: <code>${esc(id)}</code>`,
      "",
      "Отправьте сюда чек, скриншот перевода или хеш транзакции одним сообщением. Менеджер проверит перевод и включит доступ.",
      "Если заявка уже оплачена, отменена или вы её ещё не создали, откройте закрытый каталог в приложении.",
    ].join("\n"),
  en: (id: string) =>
    [
      "💳 <b>Manual payment request</b>",
      `Request code: <code>${esc(id)}</code>`,
      "",
      "Send the receipt, transfer screenshot, or transaction hash here in one message. A manager will verify it and enable access.",
      "If the request is already paid, cancelled or not created yet, open the private catalogue in the app.",
    ].join("\n"),
  ar: (id: string) =>
    [
      "💳 <b>طلب دفع يدوي</b>",
      `رمز الطلب: <code>${esc(id)}</code>`,
      "",
      "أرسل هنا الإيصال أو لقطة شاشة للتحويل أو رمز المعاملة في رسالة واحدة. سيتحقق المدير من التحويل ويفعّل الوصول.",
      "إذا كان الطلب مدفوعًا أو ملغى أو لم يُنشأ بعد، افتح الكتالوج الخاص في التطبيق.",
    ].join("\n"),
};

/**
 * The bot's answer to the app's "send the receipt" link (?start=manual_<id>):
 * the guest's own pending order again with its amount and payment details, so
 * a guest who left the app still has everything to pay; a short hint otherwise.
 */
export async function manualOrderStartText(
  orderId: string,
  userId: number | undefined,
  languageCode?: string | null,
): Promise<string> {
  const locale = guestLocale(languageCode);
  let order: ClubManualOrder | null = null;
  if (userId && dbAvailable()) {
    order = await getGuestManualOrder(orderId, userId).catch((e) => {
      console.error("[club] manual order lookup failed:", e);
      return null;
    });
  }
  if (order && order.status === "pending" && Date.parse(order.expiresAt) > Date.now()) {
    return manualOrderClientText(order, esc, locale);
  }
  return MANUAL_START_FALLBACK[locale](orderId);
}

/** Send the guest the amount, details and receipt hint; false if the bot can't reach them. */
export async function sendOrderToGuest(
  api: Api,
  order: ClubManualOrder,
  intro = "",
  lang?: Lang,
): Promise<boolean> {
  try {
    const l = lang ?? (await storedGuestLang(order.userId));
    const t = LIFE[l];
    await sendToGuest(api, order.userId, intro + manualOrderClientText(order, esc, l), {
      parse_mode: "HTML",
      reply_markup: (() => {
        const kb = new InlineKeyboard();
        // A crypto bill can be paid online instead: the access then opens by itself.
        if (order.method !== "rub" && cryptoPayEnabled()) {
          kb.text(t.payOnline, `club:crypay:${order.plan.id}:${order.scope}`).row();
        }
        return kb.text(t.orStars, `club:buy:${order.plan.id}:${order.scope}`);
      })(),
    });
    return true;
  } catch (e) {
    console.warn("[club] bill not delivered:", (e as Error).message);
    return false;
  }
}

const TX_HASH = /\b(0x[0-9a-fA-F]{64}|[0-9a-fA-F]{64})\b/;

/** Where a manager can look the transaction up; a best guess from the hash shape. */
export function explorerLink(method: ManualPaymentMethod, hash: string): string | null {
  if (hash.startsWith("0x")) return `https://etherscan.io/tx/${hash}`;
  if (method === "btc") return `https://mempool.space/tx/${hash}`;
  if (method === "usdt" || method === "usdc" || method === "crypto") {
    return `https://tronscan.org/#/transaction/${hash}`;
  }
  return null;
}

/**
 * Receipts for RUB/crypto orders. Registered before every other message handler
 * so a photo, a PDF or a transaction hash from a guest with an unpaid order
 * reaches the managers with Confirm / Reject buttons instead of being taken as
 * an upload or a chat message. Everyone else passes straight through.
 */
export function registerClubReceipts(bot: Bot, opts: ClubOptions): void {
  bot.on(["message:photo", "message:document", "message:text"], async (ctx, next) => {
    if (ctx.chat.type !== "private" || !ctx.from || opts.isAdmin(ctx.from.id) || !dbAvailable()) {
      return next();
    }
    const photo = ctx.message.photo?.at(-1);
    const text = ctx.message.text ?? "";
    // Plain text only counts when it carries a transaction hash; commands never do.
    const hash = !text || text.startsWith("/") ? null : (TX_HASH.exec(text)?.[1] ?? null);
    const fileId = photo?.file_id ?? ctx.message.document?.file_id;
    if (!fileId && !hash) return next();
    let order: ClubManualOrder | null = null;
    try {
      order = await pendingOrderFor(ctx.from.id);
    } catch (e) {
      console.error("[club] pending order lookup failed:", e);
    }
    if (!order || (hash && order.method === "rub")) return next();
    const kind = hash ? "tx" : photo ? "photo" : "document";
    const ref = hash ? `tx:${hash}` : fileId!;
    const unique = hash
      ? `tx:${hash.toLowerCase()}`
      : (photo?.file_unique_id ?? ctx.message.document?.file_unique_id ?? null);
    if (!(await attachReceipt(order.id, ref, kind, unique).catch(() => false))) return next();
    const reuse = unique
      ? await findReceiptReuse(order.id, unique).catch((e) => {
          console.warn("[club] receipt reuse check failed:", (e as Error).message);
          return [];
        })
      : [];
    const reuseWarning = receiptReuseWarning(reuse, hash ? "tx" : "file");

    const from = ctx.from;
    const what = `${scopeLabel(order.scope)} · ${order.plan.label}, ${order.amount}`;
    const link = hash ? explorerLink(order.method, hash) : null;
    const card = [
      hash ? "🔗 Хеш транзакции за закрытый каталог" : "🧾 Квитанция об оплате закрытого каталога",
      `От: ${who(from)} (${from.id})`,
      `Способ: ${MANUAL_METHOD_LABEL[order.method]} · ${order.amount}`,
      `Доступ: ${scopeLabel(order.scope)} · ${order.plan.label}`,
      `Код: ${orderCode(order.id)}`,
      ...(hash ? ["", `Хеш: ${hash}`, ...(link ? [link] : [])] : []),
      ...(reuseWarning ? ["", reuseWarning] : []),
      "",
      "Проверьте поступление. «Подтвердить» сразу откроет доступ.",
    ].join("\n");
    const kb = manualOrderKeyboard(order.id);
    const api = ctx.api;
    const deliver = async (id: number) => {
      try {
        if (kind === "tx") {
          await api.sendMessage(id, esc(card), {
            parse_mode: "HTML",
            reply_markup: kb,
            link_preview_options: { is_disabled: true },
          });
        } else if (kind === "photo") {
          await api.sendPhoto(id, fileId!, { caption: card, reply_markup: kb });
        } else {
          await api.sendDocument(id, fileId!, { caption: card, reply_markup: kb });
        }
      } catch (e) {
        throw asSendError(e);
      }
    };
    let sent = 0;
    for (const id of adminIdsWith("placement")) {
      try {
        await deliver(id);
        sent++;
      } catch (e) {
        // A paid guest waits on this card: a Telegram hiccup must not drop it.
        console.warn("[club] receipt not delivered to admin:", (e as Error).message);
        retryInBackground(
          () => deliver(id),
          e,
          (last) => reportError("club-receipt", last),
        );
      }
    }
    await logClubHistory(
      from,
      "club_receipt",
      `${hash ? "Хеш транзакции" : "Квитанция"} за закрытый каталог: ${what} (${orderCode(order.id)})` +
        (hash ? ` · ${hash}` : ""),
    );
    await ctx.reply(
      sent
        ? `✦ ${hash ? "Хеш транзакции" : "Квитанция"} получен${hash ? "" : "а"}. Менеджер проверит оплату и откроет доступ, вы получите сообщение здесь.`
        : `✦ ${hash ? "Хеш транзакции" : "Квитанция"} получен${hash ? "" : "а"}. Менеджер проверит оплату в ближайшее время.`,
    );
  });
}

/** "2 платежа" / "2 payments" / "2 دفعات". */
const partsWord = (n: number, lang: Lang) =>
  lang === "ru" ? fmtParts(n) : lang === "en" ? `${n} payments` : `${n} دفعات`;

/** A price above one Stars invoice, paid in parts: what the guest is told, per language. */
const PARTS = {
  ru: {
    goOn: (what: string, paid: number, parts: number, next: string) =>
      `Продолжаем оплату «${what}»: оплачено ${paid} из ${parts}. Следующий платёж: ${next} ⭐.`,
    intro: (what: string, total: string, max: string, parts: string, sum: string) =>
      `«${what}» стоит ${total} ⭐. Telegram принимает звёздами до ${max} ⭐ за один платёж, ` +
      `поэтому оплата пройдёт в ${parts}: ${sum}.\n` +
      "Доступ откроется сразу после последнего, следующий счёт бот пришлёт сам. " +
      "Если остановитесь на полпути, оплаченное вернём: /paysupport",
    extra: (part: number, parts: number, stars: number) =>
      `Платёж ${part} из ${parts} уже был оплачен раньше, лишние ${stars} ⭐ вернём.`,
    partial: (part: number, parts: number, left: string) =>
      `✓ Платёж ${part} из ${parts} получен. Осталось ${left}: следующий счёт ниже, ` +
      "доступ откроется после последнего.",
  },
  en: {
    goOn: (what: string, paid: number, parts: number, next: string) =>
      `Continuing the payment for “${what}”: ${paid} of ${parts} paid. Next payment: ${next} ⭐.`,
    intro: (what: string, total: string, max: string, parts: string, sum: string) =>
      `“${what}” costs ${total} ⭐. Telegram accepts up to ${max} ⭐ in one Stars payment, ` +
      `so it goes in ${parts}: ${sum}.\n` +
      "Access opens right after the last one; the bot sends each next invoice by itself. " +
      "If you stop half-way, we refund what you paid: /paysupport",
    extra: (part: number, parts: number, stars: number) =>
      `Payment ${part} of ${parts} had already been made; we'll refund the extra ${stars} ⭐.`,
    partial: (part: number, parts: number, left: string) =>
      `✓ Payment ${part} of ${parts} received. ${left} left: the next invoice is below, ` +
      "access opens after the last one.",
  },
  ar: {
    goOn: (what: string, paid: number, parts: number, next: string) =>
      `نتابع الدفع مقابل «${what}»: دُفع ${paid} من ${parts}. الدفعة التالية: ${next} ⭐.`,
    intro: (what: string, total: string, max: string, parts: string, sum: string) =>
      `«${what}» يكلّف ${total} ⭐. يقبل Telegram حتى ${max} ⭐ في الدفعة الواحدة بالنجوم، ` +
      `لذلك يتم الدفع على ${parts}: ${sum}.\n` +
      "يُفتح الوصول فور الدفعة الأخيرة، وسيرسل البوت كل فاتورة تالية بنفسه. " +
      "إذا توقفت في منتصف الطريق نُعيد ما دفعته: /paysupport",
    extra: (part: number, parts: number, stars: number) =>
      `الدفعة ${part} من ${parts} مدفوعة من قبل، وسنُعيد ${stars} ⭐ الزائدة.`,
    partial: (part: number, parts: number, left: string) =>
      `✓ استُلمت الدفعة ${part} من ${parts}. المتبقي ${left}: الفاتورة التالية أدناه، ` +
      "ويُفتح الوصول بعد الأخيرة.",
  },
} satisfies Record<Lang, Record<string, unknown>>;

/** "33 334 + 33 333 + 33 333 ⭐", or "10 × ~100 000 ⭐" for a long set. */
function partsSum(amounts: number[]): string {
  return amounts.length <= 4
    ? `${amounts.map(fmtThousands).join(" + ")} ⭐`
    : `${amounts.length} × ~${fmtThousands(amounts[0])} ⭐`;
}

/**
 * Invoice for the next unpaid part of a price above the Stars limit. A guest
 * who already paid some parts goes on with the same set, even if the price
 * changed since; a new set starts at today's price for this guest.
 */
async function sendNextPart(
  ctx: Context,
  plan: ClubPlan,
  scope: AccessScope,
  stars: number,
  base: number,
  pct: number,
): Promise<void> {
  const userId = ctx.from!.id;
  const lang = guestLocale(ctx.from?.language_code);
  const t = PARTS[lang];
  const open = await openPartSet(userId, plan, scope);
  const set = open && splitStars(open.total).length === open.parts ? open : null;
  const total = set?.total ?? stars;
  const amounts = splitStars(total);
  const part = set ? nextPart(set) : 1;
  const what = `${capital(placeLabel(scope, lang))} · ${planLabel(plan, lang)}`;
  if (set) {
    await ctx.reply(t.goOn(what, set.paid.length, set.parts, fmtThousands(amounts[part - 1])));
  } else {
    await noteCheckout(userId, plan, scope);
    if (pct > 0) {
      await ctx.reply(PAY[lang].promoApplied(pct, stars, base));
    }
    await ctx.reply(
      t.intro(
        what,
        fmtThousands(total),
        fmtThousands(STARS_INVOICE_MAX),
        partsWord(amounts.length, lang),
        partsSum(amounts),
      ),
    );
  }
  const inv = clubPartInvoicePayload(plan, scope, userId, total, part, lang);
  await ctx.replyWithInvoice(inv.title, inv.description, inv.payload, "XTR", inv.prices);
}

/** Why a part's invoice can't be paid now, or null when it can. */
async function partCheckoutError(
  q: { from: { id: number; language_code?: string }; currency: string; total_amount: number },
  p: ClubPartPayload,
): Promise<string | null> {
  const t = LIFE[guestLocale(q.from.language_code)];
  if (!dbAvailable()) return t.payOff;
  if (q.currency !== "XTR" || q.total_amount !== partAmount(p)) return t.wrongSum;
  if (p.userId !== q.from.id) return t.otherAccount;
  const open = await openPartSet(p.userId, p.plan, p.scope);
  if (open && open.total === p.stars && open.parts === p.parts) {
    return open.paid.includes(p.part) ? t.partPaid : null;
  }
  // A new set: only at the current price (or this guest's promo price).
  const base = priceFor(await clubPrices(), p.plan, p.scope);
  const promo = (await priceForGuest(q.from.id, base)).stars;
  return [base, promo].includes(p.stars) ? null : t.priceChanged;
}

export function registerClub(bot: Bot, opts: ClubOptions): void {
  // Access, discounts and billing are "placement", exactly as in the panel.
  const canPlace = (id?: number) => opts.isAdmin(id) && hasPerm(id!, "placement");

  // Promo codes. Guests: /promo CODE. Admins: /promo, /promo new CODE PCT [uses] [days], /promo off CODE.
  bot.command("promo", async (ctx) => {
    if (!dbAvailable()) return ctx.reply(LIFE[guestLocale(ctx.from?.language_code)].promoOff);
    const args = (ctx.match?.toString() ?? "").trim().split(/\s+/).filter(Boolean);
    const admin = opts.isAdmin(ctx.from?.id);
    if (admin && (args.length === 0 || args[0] === "new" || args[0] === "off")) {
      if (!canPlace(ctx.from?.id)) return ctx.reply("Нет прав на это действие.");
      if (args[0] === "new") {
        const [, code, pct, uses, days] = args;
        const ok =
          !!code &&
          (await createPromo({
            code,
            pct: Number(pct),
            maxUses: uses && uses !== "0" ? Number(uses) || null : null,
            days: days ? Number(days) || null : null,
            by: ctx.from ? who(ctx.from) : null,
          }));
        if (!ok) {
          return ctx.reply(
            "Формат: /promo new КОД ПРОЦЕНТ [сколько раз, 0 = без лимита] [дней действует]\n" +
              "Код: 3–20 латинских букв или цифр, скидка 5–90%. Пример: /promo new VIP20 20 50 30",
          );
        }
        const c = code.toUpperCase();
        return ctx.reply(
          `🎟 Промокод ${c} создан: −${Number(pct)}%.\n` +
            `Гость вводит /promo ${c} или открывает ссылку t.me/${ctx.me.username}?start=promo_${c}`,
        );
      }
      if (args[0] === "off") {
        return ctx.reply(
          args[1] && (await disablePromo(args[1])) ? "Промокод выключен." : "Промокод не найден.",
        );
      }
      const rows = await listPromos();
      return ctx.reply(
        rows.length
          ? "🎟 Промокоды\n" +
              rows
                .map(
                  (r) =>
                    `${r.active ? "✓" : "✖"} ${r.code} −${r.pct}% · использован ${r.used}` +
                    (r.max_uses !== null ? `/${r.max_uses}` : "") +
                    (r.expires_at ? ` · до ${formatDate(r.expires_at)}` : ""),
                )
                .join("\n") +
              "\n\nНовый: /promo new КОД ПРОЦЕНТ [раз] [дней] · выключить: /promo off КОД"
          : "Промокодов пока нет. Новый: /promo new КОД ПРОЦЕНТ [раз] [дней]",
      );
    }
    if (!ctx.from || !args[0]) {
      return ctx.reply(LIFE[guestLocale(ctx.from?.language_code)].promoHow);
    }
    await applyPromo(ctx, opts.webAppUrl, args[0]);
  });

  bot.command(["premium", "club"], async (ctx) => {
    if (canPlace(ctx.from?.id)) {
      await ctx.reply(await statsText(), { parse_mode: "HTML" });
    }
    await sendClubOffer(ctx, opts.webAppUrl);
  });

  startClubReminders(bot.api, opts.webAppUrl);

  bot.command("grant", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id)) return next();
    if (!canPlace(ctx.from?.id)) return ctx.reply("Нет прав на это действие.");
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const [rawId, rawDays, rawScope] = (ctx.match?.toString() ?? "").trim().split(/\s+/);
    const userId = Number(rawId);
    const forever = /^(навсегда|forever|∞)$/i.test(rawDays ?? "");
    const days = forever ? FOREVER_DAYS : Number(rawDays);
    const scope = rawScope ? parseScopeArg(rawScope) : ALL_CITIES;
    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      !Number.isInteger(days) ||
      days < 1 ||
      (!forever && days > 3660) ||
      !scope
    ) {
      return ctx.reply(
        "Формат: /grant <id пользователя> <дней|навсегда> [город|all], например /grant 123456 навсегда moscow",
      );
    }
    const expiresAt = await grantAccess(userId, scope, days, null, ctx.from);
    const where = scopeLabel(scope);
    await tellAccessOpened(ctx.api, userId, scope, expiresAt, opts.webAppUrl);
    await ctx.reply(`✅ Доступ (${where}) для ${userId} ${untilText(expiresAt)}.`);
  });

  bot.command("revoke", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id)) return next();
    if (!canPlace(ctx.from?.id)) return ctx.reply("Нет прав на это действие.");
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const [rawId, rawScope] = (ctx.match?.toString() ?? "").trim().split(/\s+/);
    const userId = Number(rawId);
    const scope = rawScope ? parseScopeArg(rawScope) : undefined;
    if (!Number.isSafeInteger(userId) || userId <= 0 || (rawScope && !scope)) {
      return ctx.reply(
        "Формат: /revoke <id пользователя> [город|all]. Без города закрывает весь доступ.",
      );
    }
    const n = await revokeAccess(userId, scope, ctx.from);
    await ctx.reply(n ? `Доступ закрыт (${n}).` : "Активного доступа не найдено.");
  });

  bot.command("members", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id)) return next();
    if (!canPlace(ctx.from?.id)) return ctx.reply("Нет прав на это действие.");
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const rows = await listActiveGrants(40);
    if (!rows.length) return ctx.reply("Сейчас ни у кого нет доступа к закрытому каталогу.");
    const lines = rows.map(
      (r) =>
        `${r.tg_username ? "@" + esc(r.tg_username) : ""} <code>${r.tg_user_id}</code> · ` +
        `${esc(scopeLabel(r.scope))} · ${untilText(r.expires_at)}`,
    );
    const ACTION: Record<string, string> = { grant: "выдан", revoke: "закрыт", refund: "возврат" };
    const log = (await listAccessLog(undefined, 10)).map(
      (r) =>
        `${formatDate(r.created_at)} · ${esc(r.actor ?? "")} · ${ACTION[r.action] ?? esc(r.action)} · ` +
        `<code>${r.tg_user_id}</code> · ${esc(scopeLabel(r.scope))}` +
        (r.expires_at && r.action !== "revoke" ? ` · ${untilText(r.expires_at)}` : ""),
    );
    await ctx.reply(
      [
        "<b>С доступом (скоро заканчиваются сверху, бессрочные внизу)</b>",
        ...lines,
        ...(log.length ? ["", "<b>Последние ручные изменения</b>", ...log] : []),
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.command("manual", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id)) return next();
    if (!canPlace(ctx.from?.id)) return ctx.reply("Нет прав на это действие.");
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const orders = await listManualOrders("pending", 30);
    if (!orders.length) return ctx.reply("Ожидающих ручных оплат нет.");
    await ctx.reply(`Ожидающих ручных оплат: ${orders.length}.`, { parse_mode: "HTML" });
    for (const order of orders) {
      await ctx.reply(manualOrderText(order), {
        parse_mode: "HTML",
        reply_markup: manualOrderKeyboard(order.id),
      });
    }
  });

  // Telegram requires bots that take payments to answer /paysupport and /terms.
  bot.command("paysupport", (ctx) =>
    ctx.reply(paysupportText(ctx.from?.language_code), { parse_mode: "HTML" }),
  );
  bot.command("terms", (ctx) =>
    ctx.reply(termsText(ctx.from?.language_code), { parse_mode: "HTML" }),
  );

  bot.callbackQuery("club:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageText(await clubText(ctx.from.id, guestLocale(ctx.from.language_code)), {
        parse_mode: "HTML",
        reply_markup: await clubKeyboard(
          opts.webAppUrl,
          guestLocale(ctx.from.language_code),
          ctx.from.id,
        ),
      })
      .catch(() => {});
  });

  bot.callbackQuery("club:scope:all", async (ctx) => {
    const lang = guestLocale(ctx.from.language_code);
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageText(await allText(lang, ctx.from.id), {
        parse_mode: "HTML",
        reply_markup: await allKeyboard(lang, ctx.from.id),
      })
      .catch(() => {});
  });

  bot.callbackQuery("club:cities", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageText(OFFER[guestLocale(ctx.from.language_code)].citiesTitle, {
        parse_mode: "HTML",
        reply_markup: citiesKeyboard(await clubCities(), guestLocale(ctx.from.language_code)),
      })
      .catch(() => {});
  });

  bot.callbackQuery(/^club:city:([a-z][a-z-]{0,40})$/, async (ctx) => {
    const slug = (ctx.match as RegExpMatchArray)[1];
    if (!isValidScope(slug)) {
      return ctx.answerCallbackQuery({ text: PAY[guestLocale(ctx.from.language_code)].noCity });
    }
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageText(await cityText(slug, guestLocale(ctx.from.language_code), ctx.from.id), {
        parse_mode: "HTML",
        reply_markup: await cityKeyboard(slug, guestLocale(ctx.from.language_code), ctx.from.id),
      })
      .catch(() => {});
  });

  bot.callbackQuery(/^club:buy:([a-z]+)(?::([a-z][a-z-]{0,40}))?$/, async (ctx) => {
    const [, planId, rawScope] = ctx.match as RegExpMatchArray;
    const scope = rawScope ?? ALL_CITIES;
    const plan =
      ctx.from && isValidScope(scope) ? await planToSell(planId, ctx.from.id, scope) : undefined;
    const lang = guestLocale(ctx.from?.language_code);
    const o = PAY[lang];
    if (!plan || !isValidScope(scope) || !ctx.from) {
      return ctx.answerCallbackQuery({ text: o.noPlan });
    }
    if (!dbAvailable()) {
      return ctx.answerCallbackQuery({ text: o.payOff, show_alert: true });
    }
    if (plan.id === FOREVER_PLAN.id && (await ownsForever(ctx.from.id, scope))) {
      return ctx.answerCallbackQuery({ text: OFFER[lang].owned, show_alert: true });
    }
    await ctx.answerCallbackQuery();
    const base = priceFor(await clubPrices(), plan, scope);
    const { stars, pct } = await priceForGuest(ctx.from.id, base);
    if (!starsPayable(stars)) {
      // Above Telegram's limit for one Stars payment: the price goes in parts.
      await sendNextPart(ctx, plan, scope, stars, base, pct);
      return;
    }
    const title = invoiceTitle(plan, scope, lang);
    await noteCheckout(ctx.from.id, plan, scope);
    if (pct > 0) {
      await ctx.reply(o.promoApplied(pct, stars, base));
    }
    await ctx.replyWithInvoice(
      title,
      clubDescription(lang),
      encodePayload(plan, scope, ctx.from.id, stars),
      "XTR",
      [{ label: title, amount: stars }],
    );
    // A second city: all cities may cost less than two cities bought apart.
    if (scope !== ALL_CITIES) {
      const prices = await clubPrices();
      const others = (await getAccess(ctx.from.id)).filter(
        (g) => g.scope !== scope && g.scope !== ALL_CITIES,
      );
      const all = prices.all[plan.id];
      if (others.length > 0 && all < stars * (others.length + 1)) {
        const names = others.map((g) => placeLabel(g.scope, lang)).join(", ");
        await ctx.reply(o.upsell(esc(names), esc(planLabel(plan, lang)), all), {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard().text(
            `${OFFER[lang].all} · ${planLabel(plan, lang)} · ${fmtThousands(all)} ⭐`,
            `club:buy:${plan.id}:all`,
          ),
        });
      }
    }
  });

  // A transfer in roubles or crypto: the guest picks a term, gets the details,
  // and a manager confirms the receipt.
  bot.callbackQuery(/^club:man:(rub|coin):([a-z][a-z-]{0,40})$/, async (ctx) => {
    const [, kind, scope] = ctx.match as RegExpMatchArray;
    const lang = guestLocale(ctx.from.language_code);
    if (!isValidScope(scope)) return ctx.answerCallbackQuery({ text: PAY[lang].noCity });
    const o = OFFER[lang];
    if (await ownsForever(ctx.from.id, scope)) {
      return ctx.answerCallbackQuery({ text: o.owned, show_alert: true });
    }
    const opts = await payOptions(scope);
    const methods: ManualPaymentMethod[] = kind === "rub" ? ["rub"] : manualCoins(opts);
    const kb = new InlineKeyboard();
    for (const m of methods) {
      for (const p of CLUB_PLANS) {
        const amount = opts.manual[m]?.[p.id];
        if (!amount) continue;
        const coin = m === "crypto" ? `${MANUAL_METHOD_LABEL.crypto} · ` : "";
        kb.text(
          `${coin}${capital(placeLabel(scope, lang))} · ${planLabel(p, lang)} · ${amount}`,
          `club:mo:${m}:${p.id}:${scope}`,
        ).row();
      }
    }
    if (!kb.inline_keyboard.length) {
      return ctx.answerCallbackQuery({ text: LIFE[lang].methodOff, show_alert: true });
    }
    if (scope === ALL_CITIES) {
      // The cheaper one-city access is always one tap away, whatever the method.
      const city = await payOptions(CITIES[0]?.slug ?? ALL_CITIES);
      const amount = methods.map((m) => city.manual[m]?.[FOREVER_PLAN.id]).find(Boolean);
      if (amount) kb.text(`${o.oneBtn(amount)} ›`, "club:cities").row();
    }
    kb.text(o.stars, `club:stars:${scope}`);
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `<b>${kind === "rub" ? o.rubTitle : o.cryptoTitle} · ${esc(placeLabel(scope, lang))}</b>\n${o.manualPick}`,
      { parse_mode: "HTML", reply_markup: kb },
    );
  });

  bot.callbackQuery(/^club:mo:([a-z]{3,6}):([a-z]+):([a-z][a-z-]{0,40})$/, async (ctx) => {
    const [, m, planId, scope] = ctx.match as RegExpMatchArray;
    const plan = offeredPlan(planId);
    const method = (MANUAL_PAYMENT_METHODS as readonly string[]).includes(m)
      ? (m as ManualPaymentMethod)
      : null;
    const lang = guestLocale(ctx.from.language_code);
    if (!plan || !method || !isValidScope(scope)) {
      return ctx.answerCallbackQuery({ text: PAY[lang].noPlan });
    }
    if (!dbAvailable()) {
      return ctx.answerCallbackQuery({ text: PAY[lang].payOff, show_alert: true });
    }
    if (await ownsForever(ctx.from.id, scope)) {
      return ctx.answerCallbackQuery({ text: OFFER[lang].owned, show_alert: true });
    }
    const placed = await placeManualOrder(ctx.from, plan, scope, method, "бот");
    if (!placed) {
      return ctx.answerCallbackQuery({ text: LIFE[lang].methodOff, show_alert: true });
    }
    await ctx.answerCallbackQuery();
    await logClubHistory(
      ctx.from,
      "club_bill",
      `Заявка на оплату переводом: ${scopeLabel(scope)} · ${plan.label}, ` +
        `${placed.order.amount} (${orderCode(placed.order.id)})`,
      "бот",
    ).catch(() => undefined);
    await sendOrderToGuest(ctx.api, placed.order, "", lang);
  });

  // Telegram Stars: the fallback, one tap further.
  bot.callbackQuery(/^club:stars:([a-z][a-z-]{0,40})$/, async (ctx) => {
    const [, scope] = ctx.match as RegExpMatchArray;
    const lang = guestLocale(ctx.from.language_code);
    if (!isValidScope(scope)) return ctx.answerCallbackQuery({ text: PAY[lang].noCity });
    const o = OFFER[lang];
    if (await ownsForever(ctx.from.id, scope)) {
      return ctx.answerCallbackQuery({ text: o.owned, show_alert: true });
    }
    const prices = await clubPrices();
    const kb = new InlineKeyboard();
    for (const p of CLUB_PLANS) {
      const stars = priceFor(prices, p, scope);
      const parts = starsPayable(stars) ? "" : ` (${o.inParts(splitStars(stars).length)})`;
      kb.text(
        `${capital(placeLabel(scope, lang))} · ${planLabel(p, lang)} · ${fmtThousands(stars)} ⭐${parts}`,
        `club:buy:${p.id}:${scope}`,
      ).row();
    }
    if (scope === ALL_CITIES) {
      kb.text(
        `${o.oneBtn(`${fmtThousands(prices.city[FOREVER_PLAN.id])} ⭐`)} ›`,
        "club:cities",
      ).row();
    }
    await ctx.answerCallbackQuery();
    await ctx.reply(`<b>${o.starsTitle} · ${esc(placeLabel(scope, lang))}</b>\n${o.starsPick}`, {
      parse_mode: "HTML",
      reply_markup: kb,
    });
  });

  // Automatic crypto payment: the guest picks a plan, then pays on the provider's page.
  bot.callbackQuery(/^club:cry:([a-z][a-z-]{0,40})$/, async (ctx) => {
    const [, scope] = ctx.match as RegExpMatchArray;
    const lang = guestLocale(ctx.from?.language_code);
    const o = PAY[lang];
    if (!isValidScope(scope)) return ctx.answerCallbackQuery({ text: o.noCity });
    if (await ownsForever(ctx.from?.id, scope)) {
      return ctx.answerCallbackQuery({ text: OFFER[lang].owned, show_alert: true });
    }
    const kb = cryptoPayEnabled() ? await cryptoKeyboard(scope, lang) : null;
    if (!kb) {
      return ctx.answerCallbackQuery({ text: o.cryptoOff, show_alert: true });
    }
    await ctx.answerCallbackQuery();
    await ctx.reply(o.cryptoIntro(esc(placeLabel(scope, lang))), {
      parse_mode: "HTML",
      reply_markup: kb,
    });
  });

  bot.callbackQuery(/^club:crypay:([a-z]+):([a-z][a-z-]{0,40})$/, async (ctx) => {
    const [, planId, scope] = ctx.match as RegExpMatchArray;
    const plan = offeredPlan(planId);
    const lang = guestLocale(ctx.from?.language_code);
    const o = PAY[lang];
    if (!plan || !isValidScope(scope) || !ctx.from) {
      return ctx.answerCallbackQuery({ text: o.noPlan });
    }
    if (await ownsForever(ctx.from.id, scope)) {
      return ctx.answerCallbackQuery({ text: OFFER[lang].owned, show_alert: true });
    }
    const res = await createCryptoInvoice({
      userId: ctx.from.id,
      username: ctx.from.username ?? null,
      plan,
      scope,
    });
    if (!res.ok) {
      return ctx.answerCallbackQuery({
        text: res.reason === "failed" ? o.billFailed : o.cryptoOff,
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery();
    await ctx.reply(
      o.bill(fmtUsd(res.usd), esc(placeLabel(scope, lang)), esc(planLabel(plan, lang))),
      { parse_mode: "HTML", reply_markup: new InlineKeyboard().url(o.toPay, res.url) },
    );
  });

  // A guest asks for access; every admin gets approve/decline buttons.
  bot.callbackQuery(/^club:ask(?::([a-z][a-z-]{0,40}))?$/, async (ctx) => {
    const scope = (ctx.match as RegExpMatchArray)[1] ?? ALL_CITIES;
    const o = PAY[guestLocale(ctx.from?.language_code)];
    if (!isValidScope(scope)) return ctx.answerCallbackQuery({ text: o.noCity });
    if (!(await allowAccessRequest(ctx.from.id))) {
      return ctx.answerCallbackQuery({ text: o.askPending, show_alert: true });
    }
    const sent = await notifyAdmins(
      accessRequestText(ctx.from, "бот", scope),
      accessRequestKeyboard(ctx.from.id, scope),
      "placement",
    );
    await ctx.answerCallbackQuery({
      text: sent ? o.askSent : o.askFailed,
      show_alert: true,
    });
  });

  bot.callbackQuery(
    /^club:(grant|deny):(\d{1,20})(?::(\d{1,5}))?(?::([a-z][a-z-]{0,40}))?$/,
    async (ctx) => {
      if (!canPlace(ctx.from?.id)) {
        return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
      }
      const [, action, rawId, rawDays, rawScope] = ctx.match as RegExpMatchArray;
      const scope = rawScope ?? ALL_CITIES;
      if (!isValidScope(scope)) return ctx.answerCallbackQuery({ text: "Город не найден." });
      const userId = Number(rawId);
      const who = ctx.from.username ? "@" + ctx.from.username : ctx.from.first_name;
      const base =
        (ctx.callbackQuery.message && "text" in ctx.callbackQuery.message
          ? ctx.callbackQuery.message.text
          : "") || "";
      let outcome: string;
      if (action === "grant") {
        if (!dbAvailable()) {
          return ctx.answerCallbackQuery({ text: "БД не подключена.", show_alert: true });
        }
        const asked = Number(rawDays) || 30;
        const days = asked >= FOREVER_DAYS ? FOREVER_DAYS : Math.min(Math.max(asked, 1), 3660);
        const res = await grantRequestedAccess(userId, scope, days, ctx.from);
        const where = scopeLabel(scope);
        if (!res.granted) {
          // Another admin (or a double tap) already approved this request.
          const until = res.expiresAt ? untilText(res.expiresAt) : "—";
          outcome = `✅ Доступ (${where}) уже выдан ${until} · ${res.by}`;
          await ctx.answerCallbackQuery({ text: outcome, show_alert: true });
          await ctx
            .editMessageText(`${base.replace(/\n\n(✅|✖) .*$/s, "")}\n\n${outcome}`)
            .catch(() => {});
          return;
        }
        outcome = `✅ Доступ (${where}) выдан ${untilText(res.expiresAt)} · ${who}`;
        await tellAccessOpened(ctx.api, userId, scope, res.expiresAt, opts.webAppUrl);
      } else {
        outcome = `✖ Отказано · ${who}`;
        // The card keeps its buttons after a refusal: a second tap must not
        // send the guest a second refusal.
        if (/\n\n✖ Отказано/.test(base)) return ctx.answerCallbackQuery({ text: "Уже отказано." });
        await sendToGuest(
          ctx.api,
          userId,
          ACCESS_DECISION[await storedGuestLang(userId)].denied,
        ).catch((e) => console.warn("[club] could not notify guest:", (e as Error).message));
      }
      await ctx.answerCallbackQuery({ text: outcome });
      await ctx
        .editMessageText(`${base.replace(/\n\n(✅|✖) .*$/s, "")}\n\n${outcome}`, {
          reply_markup: action === "grant" ? undefined : accessRequestKeyboard(userId, scope),
        })
        .catch(() => {});
    },
  );

  // Manager bills a guest from the access request: pick method, plan and city.
  bot.callbackQuery(/^club:bill:(\d{1,20}):([a-z][a-z-]{0,40})$/, async (ctx) => {
    if (!canPlace(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, rawId, scope] = ctx.match as RegExpMatchArray;
    if (!isValidScope(scope)) return ctx.answerCallbackQuery({ text: "Город не найден." });
    if (!dbAvailable())
      return ctx.answerCallbackQuery({ text: "БД не подключена.", show_alert: true });
    const kb = await billKeyboard(Number(rawId), scope);
    if (!kb) {
      return ctx.answerCallbackQuery({
        text:
          "Сначала задайте реквизиты и цены (рубли, USDT, USDC, Bitcoin, Ethereum): " +
          "Полная админка → Настройки → «Ручная оплата».",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery({ text: "Выберите способ оплаты" });
    await ctx.editMessageReplyMarkup({ reply_markup: kb }).catch(() => {});
  });

  bot.callbackQuery(/^club:billm:(\d{1,20}):([a-z]{3,6}):([a-z][a-z-]{0,40})$/, async (ctx) => {
    if (!canPlace(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, rawId, m, scope] = ctx.match as RegExpMatchArray;
    if (!isValidScope(scope) || !(MANUAL_PAYMENT_METHODS as readonly string[]).includes(m)) {
      return ctx.answerCallbackQuery({ text: "Способ не найден." });
    }
    const kb = await billKeyboard(Number(rawId), scope, m as ManualPaymentMethod);
    if (!kb) {
      return ctx.answerCallbackQuery({
        text: "Для этого способа нет цены или курса. Проверьте настройки.",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery({ text: "Выберите доступ и сумму" });
    await ctx.editMessageReplyMarkup({ reply_markup: kb }).catch(() => {});
  });

  bot.callbackQuery(/^club:billc:(\d{1,20}):([a-z]{3,6})$/, async (ctx) => {
    if (!canPlace(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, rawId, m] = ctx.match as RegExpMatchArray;
    if (!(MANUAL_PAYMENT_METHODS as readonly string[]).includes(m)) {
      return ctx.answerCallbackQuery({ text: "Способ не найден." });
    }
    await ctx.answerCallbackQuery({ text: "Выберите город" });
    await ctx
      .editMessageReplyMarkup({
        reply_markup: billCityKeyboard(Number(rawId), m as ManualPaymentMethod),
      })
      .catch(() => {});
  });

  bot.callbackQuery(/^club:billx:(\d{1,20}):([a-z][a-z-]{0,40})$/, async (ctx) => {
    if (!canPlace(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, rawId, scope] = ctx.match as RegExpMatchArray;
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageReplyMarkup({ reply_markup: accessRequestKeyboard(Number(rawId), scope) })
      .catch(() => {});
  });

  bot.callbackQuery(
    /^club:billp:(\d{1,20}):([a-z]{3,6}):([a-z]+):([a-z][a-z-]{0,40})$/,
    async (ctx) => {
      if (!canPlace(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
      const [, rawId, m, planId, scope] = ctx.match as RegExpMatchArray;
      const plan = offeredPlan(planId);
      const method = (MANUAL_PAYMENT_METHODS as readonly string[]).includes(m)
        ? (m as ManualPaymentMethod)
        : null;
      if (!plan || !method || !isValidScope(scope))
        return ctx.answerCallbackQuery({ text: "Тариф не найден." });
      if (!dbAvailable())
        return ctx.answerCallbackQuery({ text: "БД не подключена.", show_alert: true });
      const userId = Number(rawId);
      const order = await createManualOrder({ userId, plan, scope, method });
      if (!order) {
        return ctx.answerCallbackQuery({
          text: "Для этого способа не заданы реквизиты или цена. Полная админка → Настройки.",
          show_alert: true,
        });
      }
      const admin = who(ctx.from);
      const delivered = await sendOrderToGuest(ctx.api, order);
      const what = `${scopeLabel(order.scope)} · ${order.plan.label}, ${order.amount} (${orderCode(order.id)})`;
      await logClubHistory(
        { id: userId },
        "club_bill",
        `Счёт на закрытый каталог: ${what}` +
          (delivered ? "" : " · не доставлен, клиент не открыл бота"),
        admin,
      );
      const outcome = delivered
        ? `💳 Счёт отправлен: ${what} · ${admin}`
        : "❗️ Клиент не открыл бота, счёт не доставлен. Напишите ему лично.";
      await ctx.answerCallbackQuery({ text: outcome.slice(0, 190), show_alert: !delivered });
      const msg = ctx.callbackQuery.message;
      const base = (msg && "text" in msg ? msg.text : "") || "";
      await ctx
        .editMessageText(`${base}\n\n${outcome}`, {
          reply_markup: accessRequestKeyboard(userId, scope),
        })
        .catch(() => {});
    },
  );

  bot.callbackQuery(/^club:order:(approve|deny):([0-9a-f-]{36})$/, async (ctx) => {
    // The same right the admin panel requires to open paid access by hand.
    if (!opts.isAdmin(ctx.from?.id) || !hasPerm(ctx.from?.id, "placement")) {
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    }
    const [, action, orderId] = ctx.match as RegExpMatchArray;
    const decision =
      action === "approve"
        ? await approveManualOrder(orderId, ctx.from.id)
        : await rejectManualOrder(orderId, ctx.from.id);
    if (decision.kind === "not_found") {
      return ctx.answerCallbackQuery({ text: "Заявка не найдена.", show_alert: true });
    }
    if (decision.kind !== "approved" && decision.kind !== "rejected") {
      return ctx.answerCallbackQuery({
        text: decision.kind === "expired" ? "Срок заявки истёк." : "Заявка уже обработана.",
        show_alert: true,
      });
    }
    const order = decision.order;
    const msg = ctx.callbackQuery.message;
    // The card is a text message, or a receipt photo/PDF with a caption.
    const isCaption = !!msg && !("text" in msg && msg.text) && "caption" in msg;
    const base = (msg && "text" in msg ? msg.text : isCaption ? msg.caption : "") || "";
    const finish = (text: string) =>
      (isCaption
        ? ctx.editMessageCaption({ caption: text, reply_markup: undefined })
        : ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: undefined })
      ).catch(() => {});
    const admin = who(ctx.from);
    const what = `${scopeLabel(order.scope)} · ${order.plan.label}, ${order.amount} (${orderCode(order.id)})`;
    if (decision.kind === "approved") {
      const until = untilText(decision.expiresAt);
      const lang = await storedGuestLang(order.userId);
      const t = ACCESS_DECISION[lang];
      const guestUntil = untilText(decision.expiresAt, lang);
      await sendToGuest(
        ctx.api,
        order.userId,
        t.paid(esc(placeLabel(order.scope, lang)), guestUntil),
        {
          parse_mode: "HTML",
          reply_markup: opts.webAppUrl
            ? new InlineKeyboard().webApp(t.open, `${opts.webAppUrl}/premium`)
            : undefined,
        },
      ).catch((e) =>
        console.warn("[club] manual payment user notification failed:", (e as Error).message),
      );
      const outcome = `✅ Оплата подтверждена · ${esc(scopeLabel(order.scope))} · ${until} · ${esc(admin)}`;
      await ctx.answerCallbackQuery({ text: "Оплата подтверждена." });
      await finish(`${base}\n\n${isCaption ? outcome.replace(/&amp;/g, "&") : outcome}`);
      await logClubHistory(
        { id: order.userId, username: order.username ?? undefined },
        "club_paid",
        `Оплата закрытого каталога подтверждена: ${what}, доступ ${until}`,
        admin,
      );
      return;
    }
    await sendToGuest(
      ctx.api,
      order.userId,
      ACCESS_DECISION[await storedGuestLang(order.userId)].transferRejected,
    ).catch((e) =>
      console.warn("[club] manual payment rejection notification failed:", (e as Error).message),
    );
    const outcome = `✖ Ручная оплата отклонена · ${isCaption ? admin : esc(admin)}`;
    await ctx.answerCallbackQuery({ text: "Заявка отклонена." });
    await finish(`${base}\n\n${outcome}`);
    await logClubHistory(
      { id: order.userId, username: order.username ?? undefined },
      "club_rejected",
      `Оплата закрытого каталога не подтверждена: ${what}`,
      admin,
    );
  });

  bot.callbackQuery("club:stats", async (ctx) => {
    if (!isOwnerId(ctx.from?.id)) {
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    }
    await ctx.answerCallbackQuery();
    await ctx.reply(await statsText(), { parse_mode: "HTML" });
  });

  // Last check before Telegram charges the user. Rejecting here costs nothing.
  bot.on("pre_checkout_query", async (ctx) => {
    const q = ctx.preCheckoutQuery;
    if (parseQuoteStarsPayload(q.invoice_payload)) {
      const qt = QUOTE_PAY_TEXT[guestLocale(q.from.language_code)];
      const problem = quoteStarsPreCheckoutProblem(
        q.invoice_payload,
        q.from.id,
        q.currency,
        q.total_amount,
      );
      let error: string | null = problem ? qt[problem] : null;
      try {
        const quoteId = parseQuoteStarsPayload(q.invoice_payload)!.quoteId;
        if (!error && !(await quoteStarsPayable(quoteId, q.invoice_payload))) error = qt.closed;
      } catch (e) {
        console.error("[quote-lock] pre-checkout state check failed:", e);
        error = qt.checkFailed;
      }
      try {
        await (error
          ? ctx.answerPreCheckoutQuery(false, { error_message: error })
          : ctx.answerPreCheckoutQuery(true));
      } catch (e) {
        console.error("[quote-lock] answerPreCheckoutQuery failed:", e);
        recordBotError(e);
      }
      return;
    }
    const payload = parsePayload(q.invoice_payload);
    const part = payload ? null : parsePartPayload(q.invoice_payload);
    const t = LIFE[guestLocale(q.from.language_code)];
    let error: string | null = null;
    try {
      if (
        part?.part === 1 &&
        part.plan.id === FOREVER_PLAN.id &&
        (await ownsForever(q.from.id, part.scope))
      )
        error = OFFER[guestLocale(q.from.language_code)].owned;
      else if (part) error = await partCheckoutError(q, part);
      else if (!payload) error = t.stale;
      else if (!dbAvailable()) error = t.payOff;
      else if (q.currency !== "XTR" || q.total_amount !== payload.stars) error = t.wrongSum;
      else if (payload.userId !== q.from.id) error = t.otherAccount;
      else if (payload.plan.id === FOREVER_PLAN.id && (await ownsForever(q.from.id, payload.scope)))
        error = OFFER[guestLocale(q.from.language_code)].owned;
      else {
        const base = priceFor(await clubPrices(), payload.plan, payload.scope);
        const promo = (await priceForGuest(q.from.id, base)).stars;
        if (![base, promo].includes(payload.stars)) error = t.priceChanged;
      }
    } catch (e) {
      // Unanswered, Telegram cancels the payment after 10 seconds with a vague
      // error: a failed check still answers, with a clear "try later".
      console.error("[club] pre-checkout check failed:", e);
      recordBotError(e);
      error = t.payOff;
    }
    try {
      await (error
        ? ctx.answerPreCheckoutQuery(false, { error_message: error })
        : ctx.answerPreCheckoutQuery(true));
    } catch (e) {
      console.error("[club] answerPreCheckoutQuery failed:", e);
      recordBotError(e);
    }
  });

  bot.on("message:successful_payment", async (ctx) => {
    const sp = ctx.message.successful_payment;
    if (parseQuoteStarsPayload(sp.invoice_payload)) {
      const qt = QUOTE_PAY_TEXT[guestLocale(ctx.from.language_code)];
      try {
        const result = await applyQuoteStarsPayment(
          sp.invoice_payload,
          ctx.from.id,
          sp.currency,
          sp.total_amount,
          sp.telegram_payment_charge_id,
        );
        // A repeated update (Telegram retries, a restart) was bound already: no second message.
        if (result && !result.replayed) {
          await ctx.reply(qt.paid).catch(() => undefined);
          await notifyAdmins(
            `✅ Quote Lock оплачен через Telegram Stars: <code>${esc(result.quote.id)}</code>, ` +
              `charge <code>${esc(sp.telegram_payment_charge_id)}</code>.`,
          );
        }
      } catch (e) {
        // Telegram has already charged the user. Keep the event visible to an
        // owner instead of pretending that the quote was paid, and tell the
        // guest the money is not lost, so they don't pay twice.
        console.error("[quote-lock] successful_payment binding failed:", e);
        recordBotError(e);
        await ctx.reply(qt.paidLater).catch(() => undefined);
        await notifyAdmins(
          `⚠️ Stars списаны, но Quote Lock не привязан автоматически. ` +
            `Проверьте quote <code>${esc(sp.invoice_payload.slice(0, 80))}</code>, ` +
            `charge <code>${esc(sp.telegram_payment_charge_id)}</code>, ` +
            `гость <code>${ctx.from.id}</code>.`,
        );
      }
      return;
    }
    const part = parsePartPayload(sp.invoice_payload);
    if (part) return void (await partPaid(ctx, part));
    const payload = parsePayload(sp.invoice_payload);
    const from = ctx.from;
    if (
      !payload ||
      sp.currency !== "XTR" ||
      sp.total_amount !== payload.stars ||
      payload.userId !== from.id
    ) {
      console.error("[club] successful_payment with unknown payload:", sp.invoice_payload);
      await notifyAdmins(
        `⚠️ Оплата с неизвестным счётом от <code>${from.id}</code>: ${sp.total_amount} ` +
          `${esc(sp.currency)}\n<code>${esc(sp.telegram_payment_charge_id)}</code>`,
      );
      // The guest paid: they hear that a person will sort it out, not silence.
      await ctx.reply(LIFE[guestLocale(from.language_code)].paidLater).catch(() => undefined);
      return;
    }
    let res: Awaited<ReturnType<typeof recordPayment>>;
    try {
      res = await recordPayment({
        userId: from.id,
        username: from.username ?? null,
        plan: payload.plan,
        scope: payload.scope,
        stars: sp.total_amount,
        chargeId: sp.telegram_payment_charge_id,
      });
    } catch (e) {
      // The money is taken: never stay silent. Admins get the charge id to fix it by hand.
      console.error("[club] recordPayment failed:", e);
      recordBotError(e);
      await notifyAdmins(
        `❗️ Оплата закрытого каталога получена, но НЕ сохранена. Пользователь <code>${from.id}</code>, ` +
          `${sp.total_amount} ⭐, код <code>${esc(sp.telegram_payment_charge_id)}</code>. ` +
          "Проверьте БД; при необходимости верните оплату командой /refund.",
      );
      await ctx.reply(LIFE[guestLocale(from.language_code)].paidLater);
      return;
    }

    if (res.duplicate) return;
    // After the payment is saved, so a price lookup failure here can no longer
    // be reported as an unsaved payment or skip the guest's confirmation.
    await consumePromoIfDiscounted(from.id, sp.total_amount, payload.plan, payload.scope);
    await announcePaid(ctx, {
      scope: payload.scope,
      plan: payload.plan,
      stars: sp.total_amount,
      expiresAt: res.expiresAt,
      chargeId: sp.telegram_payment_charge_id,
    });
  });

  /**
   * Paid below the list price: the guest's promo code is now used up. Never
   * throws; a failure is reported, since the code would otherwise stay usable.
   */
  async function consumePromoIfDiscounted(
    userId: number,
    paid: number,
    plan: ClubPlan,
    scope: AccessScope,
  ): Promise<void> {
    try {
      if (paid < priceFor(await clubPrices(), plan, scope)) await consumePromo(userId);
    } catch (e) {
      console.warn("[promo] not consumed:", e);
      await notifyAdmins(
        `⚠️ Промокод гостя <code>${userId}</code> не списан после оплаты. ` +
          "Проверьте его вручную (/promo).",
      ).catch(() => undefined);
    }
  }

  /** The guest's confirmation and the managers' notice of a paid access. */
  async function announcePaid(
    ctx: Context,
    p: {
      scope: AccessScope;
      plan: ClubPlan;
      stars: number;
      expiresAt: Date | null;
      chargeId: string;
      note?: string;
    },
  ): Promise<void> {
    const from = ctx.from!;
    const until = p.expiresAt ? untilText(p.expiresAt) : "—";
    const lang = guestLocale(from.language_code);
    const t = ACCESS_DECISION[lang];
    try {
      await ctx.reply(
        t.paid(esc(placeLabel(p.scope, lang)), p.expiresAt ? untilText(p.expiresAt, lang) : "—"),
        {
          parse_mode: "HTML",
          reply_markup: opts.webAppUrl
            ? new InlineKeyboard().webApp(t.open, `${opts.webAppUrl}/premium`)
            : undefined,
        },
      );
    } catch (e) {
      console.error("[club] payment confirmation message failed:", e);
      recordBotError(e);
      await notifyAdmins(
        `⚠️ Оплата сохранена, но подтверждение не доставлено пользователю <code>${from.id}</code>. ` +
          `Код оплаты: <code>${esc(p.chargeId)}</code>.`,
      );
    }

    try {
      await notifyAdmins(
        [
          "🔒 <b>Новая оплата закрытого каталога</b>",
          `От: ${from.username ? "@" + esc(from.username) : esc(from.first_name)} (<code>${from.id}</code>)`,
          `Доступ: ${esc(scopeLabel(p.scope))} · ${PLAN_LABEL[p.plan.id]} · ${p.stars} ⭐${p.note ? ` (${esc(p.note)})` : ""}`,
          `Доступ: ${until}`,
          `Код оплаты: <code>${esc(p.chargeId)}</code>`,
        ].join("\n"),
      );
    } catch (e) {
      console.error("[club] payment admin notification failed:", e);
      recordBotError(e);
    }
  }

  /** One part of a price above the Stars limit: wait for the rest, or open access with the last. */
  async function partPaid(ctx: Context, p: ClubPartPayload): Promise<void> {
    const sp = ctx.message!.successful_payment!;
    const from = ctx.from!;
    const who = from.username ? "@" + esc(from.username) : esc(from.first_name);
    const code = sp.telegram_payment_charge_id;
    if (sp.currency !== "XTR" || sp.total_amount !== partAmount(p) || p.userId !== from.id) {
      console.error("[club] successful_payment with unknown payload:", sp.invoice_payload);
      await notifyAdmins(
        `⚠️ Оплата с неизвестным счётом от <code>${from.id}</code>: ${sp.total_amount} ` +
          `${esc(sp.currency)}\n<code>${esc(code)}</code>`,
      );
      return;
    }
    let res: Awaited<ReturnType<typeof recordPaymentPart>>;
    try {
      res = await recordPaymentPart({
        userId: from.id,
        username: from.username ?? null,
        plan: p.plan,
        scope: p.scope,
        total: p.stars,
        part: p.part,
        parts: p.parts,
        stars: sp.total_amount,
        chargeId: code,
      });
    } catch (e) {
      console.error("[club] recordPaymentPart failed:", e);
      recordBotError(e);
      await notifyAdmins(
        `❗️ Часть оплаты закрытого каталога получена, но НЕ сохранена. Пользователь ` +
          `<code>${from.id}</code>, платёж ${p.part} из ${p.parts}, ${sp.total_amount} ⭐, код ` +
          `<code>${esc(code)}</code>. Проверьте БД; при необходимости верните командой /refund.`,
      );
      await ctx.reply(LIFE[guestLocale(from.language_code)].partLater);
      return;
    }
    if (res.kind === "duplicate") return;
    if (res.kind === "extra") {
      await notifyAdmins(
        `⚠️ ${who} (<code>${from.id}</code>) оплатил платёж ${p.part} из ${p.parts} второй раз ` +
          `(${sp.total_amount} ⭐). Верните лишнее: <code>/refund ${esc(code)}</code>`,
      );
      await ctx.reply(
        PARTS[guestLocale(from.language_code)].extra(p.part, p.parts, sp.total_amount),
      );
      return;
    }
    if (res.kind === "partial") {
      const left = p.parts - res.paid.length;
      const lang = guestLocale(from.language_code);
      await ctx.reply(PARTS[lang].partial(p.part, p.parts, partsWord(left, lang)));
      const inv = clubPartInvoicePayload(p.plan, p.scope, from.id, p.stars, res.next, lang);
      await ctx.replyWithInvoice(inv.title, inv.description, inv.payload, "XTR", inv.prices);
      await notifyAdmins(
        `🔒 ${who} (<code>${from.id}</code>) оплатил ${p.part}-й платёж из ${p.parts} за ` +
          `${esc(scopeLabel(p.scope))} · ${PLAN_LABEL[p.plan.id]}: ${sp.total_amount} ⭐ из ` +
          `${p.stars} ⭐. Код: <code>${esc(code)}</code>`,
      ).catch(() => undefined);
      return;
    }
    await consumePromoIfDiscounted(from.id, p.stars, p.plan, p.scope);
    await announcePaid(ctx, {
      scope: p.scope,
      plan: p.plan,
      stars: p.stars,
      expiresAt: res.expiresAt,
      chargeId: res.chargeId,
      note: fmtParts(p.parts),
    });
  }

  // Telegram reports every refund of a Stars payment, including ones not made
  // through /refund: take the paid days back once and tell the managers.
  bot.on("message:refunded_payment", async (ctx) => {
    const rp = ctx.message.refunded_payment;
    const chargeId = rp.telegram_payment_charge_id;
    if (!dbAvailable()) return;
    try {
      if (parseQuoteStarsPayload(rp.invoice_payload)) {
        const result = await applyQuoteStarsRefundNotice(
          rp.invoice_payload,
          ctx.from?.id ?? 0,
          chargeId,
        );
        if (result) {
          await notifyAdmins(
            `↩︎ Quote Lock refund подтверждён Telegram: <code>${esc(result.quote.id)}</code>, ` +
              `charge <code>${esc(chargeId)}</code>.`,
          );
        }
        return;
      }
      const listing = isListingPayload(rp.invoice_payload);
      const changed = listing
        ? await markListingRefunded(chargeId)
        : await markRefunded(chargeId, { first_name: "Telegram" });
      if (!changed && !listing) {
        // One part of a price paid in several invoices.
        const part = await findPaymentPart(chargeId);
        if (!part || !(await markPartRefunded(chargeId))) return;
        const whole = part.payment_charge;
        const taken = whole ? await markRefunded(whole, { first_name: "Telegram" }) : false;
        await notifyAdmins(
          `↩︎ Telegram сообщил о возврате ${rp.total_amount} ⭐ от <code>${part.tg_user_id}</code> ` +
            `(закрытый каталог, платёж ${part.part} из ${part.parts}).` +
            (taken ? " Доступ по этой оплате снят." : "") +
            (whole ? `\nВернуть остальные платежи: <code>/refund ${esc(whole)}</code>` : ""),
        );
        return;
      }
      if (!changed) return;
      await notifyAdmins(
        `↩︎ Telegram сообщил о возврате ${rp.total_amount} ⭐ от <code>${ctx.from?.id ?? "?"}</code> ` +
          `(${listing ? "размещение анкеты" : "закрытый каталог"}), срок уменьшен.\n` +
          `Код оплаты: <code>${esc(chargeId)}</code>`,
      );
    } catch (e) {
      console.error("[club] refunded_payment not applied:", e);
      recordBotError(e);
    }
  });

  bot.command("refund", async (ctx, next) => {
    // Money goes back only by the owner's decision, never a manager's.
    if (!isOwnerId(ctx.from?.id)) return next();
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    let chargeId = ctx.match?.toString().trim();
    if (!chargeId) return ctx.reply("Формат: /refund <код оплаты> (код есть в /premium).");
    let pay = await findPayment(chargeId);
    if (!pay) {
      // A code of one part: a finished set goes back whole, otherwise just this part.
      const part = await findPaymentPart(chargeId);
      if (part?.payment_charge) {
        chargeId = part.payment_charge;
        pay = await findPayment(chargeId);
      } else if (part) {
        if (part.status === "refunded") return ctx.reply("Этот платёж уже возвращён.");
        try {
          await ctx.api.refundStarPayment(part.tg_user_id, part.charge_id);
        } catch (e) {
          if (!isAlreadyRefunded(e)) {
            console.error("[club] refundStarPayment failed:", e);
            return ctx.reply(`Telegram отклонил возврат: ${(e as Error).message}`);
          }
        }
        await markPartRefunded(part.charge_id);
        return ctx.reply(
          `↩︎ Возвращено ${part.stars} ⭐ (платёж ${part.part} из ${part.parts}). ` +
            "Доступ по нему не открывался.",
        );
      }
    }
    if (!pay) return ctx.reply("Оплата с таким кодом не найдена.");
    if (chargeId.startsWith(SPLIT_CHARGE_PREFIX)) {
      // Paid in several invoices: each goes back on its own charge id.
      const parts = (await partsOfPayment(chargeId)).filter((x) => x.status !== "refunded");
      if (!parts.length && pay.status === "refunded") {
        return ctx.reply("Эта оплата уже возвращена.");
      }
      let back = 0;
      for (const x of parts) {
        try {
          await ctx.api.refundStarPayment(x.tg_user_id, x.charge_id);
        } catch (e) {
          if (!isAlreadyRefunded(e)) {
            console.error("[club] refundStarPayment failed:", e);
            return ctx.reply(
              `Telegram отклонил возврат платежа ${x.part} из ${x.parts}: ${(e as Error).message}. ` +
                `Возвращено до этого: ${back} ⭐. Повторите /refund ${chargeId}.`,
            );
          }
        }
        await markPartRefunded(x.charge_id);
        back += x.stars;
      }
      if (pay.status !== "refunded") await markRefunded(chargeId, ctx.from);
      return ctx.reply(
        `↩︎ Возвращено ${back} ⭐ (${fmtParts(parts.length)}), ${refundedDaysText(pay.days)}.`,
      );
    }
    if (pay.status === "refunded") return ctx.reply("Эта оплата уже возвращена.");
    if (pay.provider === "nowpayments") {
      // Crypto cannot be sent back through Telegram: the manager returns it from
      // the NOWPayments account, and here only the access is taken back.
      await markRefunded(chargeId, ctx.from);
      return ctx.reply(
        `↩︎ Доступ: ${refundedDaysText(pay.days)}. Саму сумму (${pay.amount ?? "крипта"}) верните ` +
          "клиенту из кабинета NOWPayments.",
      );
    }
    try {
      await ctx.api.refundStarPayment(Number(pay.tg_user_id), chargeId);
    } catch (e) {
      if (!isAlreadyRefunded(e)) {
        console.error("[club] refundStarPayment failed:", e);
        return ctx.reply(`Telegram отклонил возврат: ${(e as Error).message}`);
      }
      console.warn("[club] charge already refunded in Telegram; syncing access:", chargeId);
    }
    await markRefunded(chargeId, ctx.from);
    await ctx.reply(`↩︎ Возвращено ${pay.stars} ⭐, ${refundedDaysText(pay.days)}.`);
  });
}
