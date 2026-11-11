import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, guestLocale, notifyAdmins } from "@/server/inquiry";
import { cityName } from "@/lib/cities";
import {
  CLUB_PLANS,
  clubPrices,
  offeredPlan,
  parsePayload,
  parsePartPayload,
  priceFor,
  ALL_CITIES,
  scopeLabel,
  untilText,
  STARS_INVOICE_MAX,
  starsPayable,
  type AccessScope,
} from "@/server/club";
import {
  GIFT_LINK_DAYS,
  GIFT_START_RE,
  PASS_DAYS,
  PASS_LINK_DAYS,
  createPass,
  encodeGiftPayload,
  getGift,
  giftBlocker,
  passGiverActive,
  giftLink,
  giftShareUrl,
  giftStats,
  isGiftPayload,
  claimGiftForRefund,
  listOpenGifts,
  reopenGift,
  markGiftRefunded,
  parseGiftPayload,
  passQuota,
  recordGiftPurchase,
  redeemGift,
  type GiftKind,
  type RedeemResult,
} from "@/server/gifts";
import { acceptReferral, ensureMember } from "@/server/loyalty";
import { recordBotError } from "./status";
import { storedGuestLang } from "./guest-lang";
import { sendToGuest } from "@/server/guest-message";
import { hasPerm, isOwnerId } from "@/server/telegram-auth";

type GiftOptions = { isAdmin: (id?: number) => boolean; webAppUrl: string };
export type GiftLang = "ru" | "en" | "ar";

/** The language a gift message goes out in: the Telegram language of whoever it is for. */
const langOf = (ctx: Context): GiftLang => guestLocale(ctx.from?.language_code);

const PLAN_LABEL: Record<GiftLang, Record<string, string>> = {
  ru: { month: "30 дней", year: "12 месяцев", forever: "навсегда" },
  en: { month: "30 days", year: "12 months", forever: "forever" },
  ar: { month: "30 يومًا", year: "12 شهرًا", forever: "دائم" },
};

/** "все города" / "all cities" / a city name, in the guest's language. */
export function scopeIn(scope: AccessScope, lang: GiftLang): string {
  if (scope === ALL_CITIES) return { ru: "все города", en: "all cities", ar: "كل المدن" }[lang];
  return lang === "ru" ? scopeLabel(scope) : cityName(scope, lang);
}

/** "14.10.2026, 21:30" (Moscow): a 48-hour pass needs the hour, not only the day. */
export function formatUntil(d: Date): string {
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });
}

const MSK = { ru: "по Москве", en: "Moscow time", ar: "بتوقيت موسكو" };
const UNTIL = { ru: "до", en: "until", ar: "حتى" };

type Blocker = Exclude<RedeemResult, { ok: true }>["reason"];

/** Every guest-facing line of gifts and passes, per language. Admin texts stay Russian. */
export const GT = {
  ru: {
    menuTitle: "<b>🎁 Подарок без имени</b>",
    menuAbout:
      "Подарите другу доступ к закрытому каталогу TRUMP CURVES. Вы получите ссылку, " +
      "которую можно переслать в любой чат, а в превью не будет ни названия, ни слова об агентстве.",
    menuRules: [
      "• Друг не узнает, от кого подарок, если вы сами не скажете.",
      "• Вы не узнаете, кто его открыл: придёт только «подарок открыт».",
      `• Ссылка срабатывает один раз и действует ${GIFT_LINK_DAYS} дней. Неоткрытый подарок можно вернуть: /paysupport.`,
      "• Только для совершеннолетних (18+).",
    ],
    passesTitle: "<b>🎟 Гостевые пропуска</b>",
    passesAbout: (where: string, left: number, total: number) =>
      `Вы можете бесплатно пригласить друга на ${PASS_DAYS * 24} часов в закрытый каталог ` +
      `(${where}). Осталось в этом месяце: <b>${left} из ${total}</b>.`,
    passesInline: (bot: string) =>
      `Быстрее всего прямо в переписке: в любом чате наберите @${bot} и выберите пропуск.`,
    buyButton: (plan: string, stars: number) => `🎁 ${plan} · все города · ${stars} ⭐`,
    passButton: "🎟 Создать гостевой пропуск",
    mineButton: (n: number) => `🔗 Мои неоткрытые ссылки (${n})`,
    giftsOff: "Подарки временно недоступны. Попробуйте чуть позже.",
    passesOff: "Гостевые пропуска временно недоступны. Попробуйте чуть позже.",
    passesGone: "Гостевые пропуска больше не выдаются. Подарить другу доступ можно здесь: /gift",
    giftReady: "🎁 <b>Подарок готов</b>",
    passReady: "🎟 <b>Гостевой пропуск готов</b>",
    forward: "Перешлите эту ссылку тому, кого хотите пригласить. Она срабатывает один раз:",
    giftLinkNote: `Действует ${GIFT_LINK_DAYS} дней. Когда подарок откроют, мы напишем вам без имён.`,
    passLinkNote:
      `Пропуск для нового гостя, открывает закрытый каталог на ${PASS_DAYS * 24} часов. ` +
      `Ссылка действует ${PASS_LINK_DAYS} дней; если её не откроют, пропуск вернётся к вам.`,
    shareButton: "↗ Отправить другу",
    passesLeft: (n: number) => `Осталось пропусков в этом месяце: ${n}.`,
    blocker: {
      unknown: "Ссылка не найдена. Проверьте, что её скопировали целиком.",
      used: "Этот подарок уже открыт. Каждая ссылка срабатывает один раз.",
      expired: "Срок этой ссылки истёк. Попросите прислать новую.",
      refunded: "Этот подарок отменён.",
      own: "Это ваша собственная ссылка: перешлите её другу, открыть её может только он.",
      not_new:
        "Гостевой пропуск только для тех, кто ещё не пользовался закрытым каталогом. " +
        "Продлить доступ можно здесь: /premium",
      revoked: "Это приглашение больше не действует. Открыть закрытый каталог: /premium",
    } satisfies Record<Blocker, string>,
    alreadyYours: "Эта ссылка уже открыта вами, доступ действует. Посмотреть его можно в /profile.",
    offerGift: (plan: string, where: string) =>
      `🎁 <b>Вам подарили доступ к закрытому каталогу TRUMP CURVES</b>: ${plan} (${where}).`,
    offerPass: (hours: number, where: string) =>
      `🎟 <b>Вас пригласили в закрытый каталог TRUMP CURVES</b>: гостевой пропуск на ${hours} часов (${where}).`,
    days: (n: number) => `${n} дн.`,
    offerAbout: "Там ТОП-модели, медийные личности и блогеры, которых нет в открытом каталоге.",
    offerPrivacy: "Кто сделал подарок, мы не раскрываем. О вас дарителю тоже ничего не сообщим.",
    offerAdult:
      "Только для совершеннолетних. Нажимая кнопку, вы подтверждаете, что вам 18 лет или больше.",
    confirmButton: "✓ Мне есть 18, активировать",
    thankGift:
      "🎁 Ваш подарок открыт. Кому именно, мы не сообщаем: приватность одинакова для всех. Спасибо!",
    thankPass:
      "🎟 Ваш гостевой пропуск активирован. Если друг станет нашим гостем, ваш статус вырастет: /bonus",
    opened: (where: string) => `✦ <b>Закрытый каталог открыт</b> (${where}).`,
    until: (date: string) => `Доступ действует <b>${date}</b>. Всё строго конфиденциально.`,
    afterPass:
      "Когда пропуск закончится, продлить доступ можно в /premium. А в /gift можно сделать такой же подарок другу.",
    afterGift: "Захотите порадовать кого-то так же: /gift",
    openCatalogue: "Открыть закрытый каталог",
    redeemFailed: "Не удалось открыть подарок. Попробуйте ещё раз чуть позже.",
    notPaid:
      "Доступ, полученный в подарок или по гостевому пропуску, нельзя передать дальше. " +
      "Пропуска для друзей появятся, когда вы оформите доступ сами: /premium",
    noAccess:
      "Гостевые пропуска есть у гостей с открытым закрытым каталогом. Открыть доступ: /premium",
    limit:
      "Пропуска на этот месяц закончились. Неоткрытые ссылки возвращаются через " +
      `${PASS_LINK_DAYS} дней. А подарить доступ можно всегда: /gift`,
    noOpen: "Неоткрытых ссылок нет.",
    planMissing: "Тариф не найден. Откройте /gift заново.",
    payOff: "Оплата временно недоступна. Попробуйте чуть позже.",
    overLimit: (plan: string, stars: number) =>
      `Подарок «${plan}» стоит ${stars} ⭐, а Telegram принимает звёздами до ` +
      `${STARS_INVOICE_MAX} ⭐ за один платёж. Напишите сюда в чат: менеджер оформит такой подарок вручную.`,
    invoiceTitle: (plan: string) =>
      `Подарок · все города · ${{ month: "мес", year: "год" }[plan] ?? "навсегда"}`,
    invoiceAbout:
      "Подарочный доступ к закрытому каталогу TRUMP CURVES для другого человека. Вы получите " +
      "ссылку-подарок, имя дарителя не раскрывается. Только просмотр анкет, 18+.",
    invoiceAboutApp:
      "Подарочный доступ к закрытому каталогу TRUMP CURVES для другого человека. Ссылка-подарок " +
      "придёт в чат с ботом, имя дарителя не раскрывается. Только просмотр анкет, 18+.",
    passFromApp: (link: string) =>
      `🎟 Гостевой пропуск на ${PASS_DAYS * 24} часов. Перешлите ссылку другу, она срабатывает один раз:\n${link}`,
    stale: "Этот счёт устарел. Откройте /gift заново.",
    wrongSum: "Неверная сумма. Откройте /gift заново.",
    otherAccount: "Этот счёт выписан на другой аккаунт.",
    priceChanged: "Цена изменилась. Откройте /gift заново, чтобы увидеть новую.",
    nudge: (left: number) =>
      `🎟 Теперь вы можете пригласить друзей. Гостевых пропусков: ${left}, каждый ` +
      `бесплатно открывает другу закрытый каталог на ${PASS_DAYS * 24} часов. Ваше имя мы не называем.`,
    nudgeButton: "🎟 Пригласить друга",
    savedLater: "Оплата получена. Менеджер пришлёт ссылку-подарок лично в ближайшее время.",
    refunded: (stars: number) =>
      `↩︎ Неоткрытый подарок отменён, ${stars} ⭐ вернулись на ваш счёт в Telegram. Ссылка больше не сработает.`,
    linkLater:
      "Оплата получена, подарок сохранён. Ссылка не дошла из-за сбоя Telegram: нажмите «Мои неоткрытые ссылки» в /gift.",
  },
  en: {
    menuTitle: "<b>🎁 An anonymous gift</b>",
    menuAbout:
      "Give a friend access to the TRUMP CURVES private catalogue. You get a link to forward " +
      "to any chat, and its preview shows no name and no word about the agency.",
    menuRules: [
      "• Your friend won't know who the gift is from unless you tell them.",
      "• You won't learn who opened it: you only get “your gift has been opened”.",
      `• The link works once and stays valid for ${GIFT_LINK_DAYS} days. An unopened gift can be refunded: /paysupport.`,
      "• Adults only (18+).",
    ],
    passesTitle: "<b>🎟 Guest passes</b>",
    passesAbout: (where: string, left: number, total: number) =>
      `You can invite a friend to the private catalogue for free for ${PASS_DAYS * 24} hours ` +
      `(${where}). Left this month: <b>${left} of ${total}</b>.`,
    passesInline: (bot: string) =>
      `The quickest way is right in a conversation: type @${bot} in any chat and pick the pass.`,
    buyButton: (plan: string, stars: number) => `🎁 ${plan} · all cities · ${stars} ⭐`,
    passButton: "🎟 Create a guest pass",
    mineButton: (n: number) => `🔗 My unopened links (${n})`,
    giftsOff: "Gifts are temporarily unavailable. Please try again a little later.",
    passesOff: "Guest passes are temporarily unavailable. Please try again a little later.",
    passesGone: "Guest passes are no longer issued. You can give a friend access as a gift: /gift",
    giftReady: "🎁 <b>Your gift is ready</b>",
    passReady: "🎟 <b>Your guest pass is ready</b>",
    forward: "Forward this link to the person you want to invite. It works once:",
    giftLinkNote: `Valid for ${GIFT_LINK_DAYS} days. When the gift is opened, we'll let you know without names.`,
    passLinkNote:
      `A pass for a new guest: it opens the private catalogue for ${PASS_DAYS * 24} hours. ` +
      `The link is valid for ${PASS_LINK_DAYS} days; if nobody opens it, the pass comes back to you.`,
    shareButton: "↗ Send to a friend",
    passesLeft: (n: number) => `Passes left this month: ${n}.`,
    blocker: {
      unknown: "Link not found. Check that it was copied in full.",
      used: "This gift has already been opened. Each link works only once.",
      expired: "This link has expired. Ask for a new one.",
      refunded: "This gift has been cancelled.",
      own: "This is your own link: forward it to a friend, only they can open it.",
      not_new:
        "A guest pass is only for people who haven't used the private catalogue before. " +
        "You can extend your access here: /premium",
      revoked: "This invitation is no longer valid. Open the private catalogue: /premium",
    } satisfies Record<Blocker, string>,
    alreadyYours:
      "You have already opened this link and your access is active. See it in /profile.",
    offerGift: (plan: string, where: string) =>
      `🎁 <b>You've been given access to the TRUMP CURVES private catalogue</b>: ${plan} (${where}).`,
    offerPass: (hours: number, where: string) =>
      `🎟 <b>You're invited to the TRUMP CURVES private catalogue</b>: a ${hours}-hour guest pass (${where}).`,
    days: (n: number) => `${n} days`,
    offerAbout:
      "It has top models, public figures and bloggers you won't find in the open catalogue.",
    offerPrivacy: "We never reveal who sent the gift, and we tell the sender nothing about you.",
    offerAdult: "Adults only. By tapping the button you confirm that you are 18 or older.",
    confirmButton: "✓ I'm 18+, activate",
    thankGift:
      "🎁 Your gift has been opened. We don't say by whom: privacy is the same for everyone. Thank you!",
    thankPass:
      "🎟 Your guest pass has been activated. If your friend becomes our guest, your status grows: /bonus",
    opened: (where: string) => `✦ <b>The private catalogue is open</b> (${where}).`,
    until: (date: string) => `Access is valid <b>${date}</b>. Everything is strictly confidential.`,
    afterPass:
      "When the pass ends, you can extend access in /premium. And /gift lets you give a friend the same gift.",
    afterGift: "Want to treat someone the same way? /gift",
    openCatalogue: "Open the private catalogue",
    redeemFailed: "We couldn't open the gift. Please try again a little later.",
    notPaid:
      "Access received as a gift or with a guest pass can't be passed on. " +
      "Passes for friends appear once you get access yourself: /premium",
    noAccess: "Guest passes are for guests with private catalogue access. Get access: /premium",
    limit:
      "You've used all your passes this month. Unopened links come back after " +
      `${PASS_LINK_DAYS} days. You can always give access as a gift: /gift`,
    noOpen: "You have no unopened links.",
    planMissing: "Plan not found. Open /gift again.",
    payOff: "Payment is temporarily unavailable. Please try again a little later.",
    overLimit: (plan: string, stars: number) =>
      `The “${plan}” gift costs ${stars} ⭐, and Telegram accepts up to ${STARS_INVOICE_MAX} ⭐ ` +
      "per payment. Write here in the chat and a manager will arrange this gift for you.",
    invoiceTitle: (plan: string) =>
      `Gift · all cities · ${{ month: "month", year: "year" }[plan] ?? "forever"}`,
    invoiceAbout:
      "Gift access to the TRUMP CURVES private catalogue for someone else. You get a gift " +
      "link; the giver's name is never revealed. Viewing profiles only, 18+.",
    invoiceAboutApp:
      "Gift access to the TRUMP CURVES private catalogue for someone else. The gift link " +
      "arrives in the bot chat; the giver's name is never revealed. Viewing profiles only, 18+.",
    passFromApp: (link: string) =>
      `🎟 A ${PASS_DAYS * 24}-hour guest pass. Forward the link to a friend; it works once:\n${link}`,
    stale: "This invoice is out of date. Open /gift again.",
    wrongSum: "Wrong amount. Open /gift again.",
    otherAccount: "This invoice was issued to another account.",
    priceChanged: "The price has changed. Open /gift again to see the new one.",
    nudge: (left: number) =>
      `🎟 You can now invite friends. Guest passes: ${left}; each one opens the private ` +
      `catalogue for a friend for free for ${PASS_DAYS * 24} hours. We never mention your name.`,
    nudgeButton: "🎟 Invite a friend",
    savedLater: "Payment received. A manager will send you the gift link personally very soon.",
    refunded: (stars: number) =>
      `↩︎ Your unopened gift has been cancelled and ${stars} ⭐ returned to your Telegram balance. The link no longer works.`,
    linkLater:
      "Payment received and the gift is saved. Telegram didn't deliver the link: tap “My unopened links” in /gift.",
  },
  ar: {
    menuTitle: "<b>🎁 هدية بلا اسم</b>",
    menuAbout:
      "أهدِ صديقك الوصول إلى الكتالوج الخاص لدى TRUMP CURVES. ستحصل على رابط يمكنك " +
      "إرساله إلى أي محادثة، ولن تظهر في معاينته أي تسمية أو إشارة إلى الوكالة.",
    menuRules: [
      "• لن يعرف صديقك ممن الهدية ما لم تخبره بنفسك.",
      "• لن تعرف من فتحها: تصلك فقط رسالة «فُتحت هديتك».",
      `• يعمل الرابط مرة واحدة ويبقى صالحًا ${GIFT_LINK_DAYS} يومًا. يمكن استرداد الهدية غير المفتوحة: /paysupport.`,
      "• للبالغين فقط (‎18+‎).",
    ],
    passesTitle: "<b>🎟 تصاريح الضيوف</b>",
    passesAbout: (where: string, left: number, total: number) =>
      `يمكنك دعوة صديق مجانًا إلى الكتالوج الخاص لمدة ${PASS_DAYS * 24} ساعة ` +
      `(${where}). المتبقي هذا الشهر: <b>${left} من ${total}</b>.`,
    passesInline: (bot: string) =>
      `الأسرع مباشرة في المحادثة: اكتب ‎@${bot}‎ في أي محادثة واختر التصريح.`,
    buyButton: (plan: string, stars: number) => `🎁 ${plan} · كل المدن · ${stars} ⭐`,
    passButton: "🎟 إنشاء تصريح ضيف",
    mineButton: (n: number) => `🔗 روابطي غير المفتوحة (${n})`,
    giftsOff: "الهدايا غير متاحة مؤقتًا. حاول مرة أخرى بعد قليل.",
    passesOff: "تصاريح الضيوف غير متاحة مؤقتًا. حاول مرة أخرى بعد قليل.",
    passesGone: "لم تعد تصاريح الضيوف متاحة. يمكنك إهداء صديق الوصول: /gift",
    giftReady: "🎁 <b>هديتك جاهزة</b>",
    passReady: "🎟 <b>تصريح الضيف جاهز</b>",
    forward: "أرسل هذا الرابط إلى من تريد دعوته. يعمل مرة واحدة:",
    giftLinkNote: `صالح ${GIFT_LINK_DAYS} يومًا. عندما تُفتح الهدية سنخبرك دون ذكر أسماء.`,
    passLinkNote:
      `تصريح لضيف جديد يفتح الكتالوج الخاص لمدة ${PASS_DAYS * 24} ساعة. ` +
      `الرابط صالح ${PASS_LINK_DAYS} أيام؛ وإذا لم يُفتح يعود التصريح إليك.`,
    shareButton: "↗ أرسل إلى صديق",
    passesLeft: (n: number) => `التصاريح المتبقية هذا الشهر: ${n}.`,
    blocker: {
      unknown: "الرابط غير موجود. تأكد من نسخه كاملًا.",
      used: "هذه الهدية فُتحت بالفعل. كل رابط يعمل مرة واحدة فقط.",
      expired: "انتهت صلاحية هذا الرابط. اطلب رابطًا جديدًا.",
      refunded: "أُلغيت هذه الهدية.",
      own: "هذا رابطك أنت: أرسله إلى صديق، فهو وحده من يستطيع فتحه.",
      not_new:
        "تصريح الضيف مخصّص لمن لم يستخدم الكتالوج الخاص من قبل. " +
        "يمكنك تمديد وصولك هنا: /premium",
      revoked: "هذه الدعوة لم تعد صالحة. افتح الكتالوج الخاص: /premium",
    } satisfies Record<Blocker, string>,
    alreadyYours: "لقد فتحت هذا الرابط بالفعل ووصولك ساري المفعول. يمكنك رؤيته في /profile.",
    offerGift: (plan: string, where: string) =>
      `🎁 <b>أُهدي إليك الوصول إلى الكتالوج الخاص لدى TRUMP CURVES</b>: ${plan} (${where}).`,
    offerPass: (hours: number, where: string) =>
      `🎟 <b>أنت مدعو إلى الكتالوج الخاص لدى TRUMP CURVES</b>: تصريح ضيف لمدة ${hours} ساعة (${where}).`,
    days: (n: number) => `${n} يومًا`,
    offerAbout: "فيه عارضات بارزات وشخصيات عامة ومدوّنات غير موجودات في الكتالوج المفتوح.",
    offerPrivacy: "لا نكشف من أرسل الهدية، ولا نخبر المُهدي بأي شيء عنك.",
    offerAdult: "للبالغين فقط. بالضغط على الزر تؤكد أن عمرك 18 عامًا أو أكثر.",
    confirmButton: "✓ عمري 18+، فعّل",
    thankGift: "🎁 فُتحت هديتك. لا نذكر من فتحها: الخصوصية واحدة للجميع. شكرًا لك!",
    thankPass: "🎟 فُعّل تصريح الضيف الذي أرسلته. إذا أصبح صديقك ضيفًا لدينا يرتفع مستواك: /bonus",
    opened: (where: string) => `✦ <b>الكتالوج الخاص مفتوح</b> (${where}).`,
    until: (date: string) => `الوصول صالح <b>${date}</b>. كل شيء بسرية تامة.`,
    afterPass:
      "عندما ينتهي التصريح يمكنك تمديد الوصول عبر /premium. ومن /gift يمكنك إهداء صديق الهدية نفسها.",
    afterGift: "إن أردت إسعاد شخص آخر بالطريقة نفسها: /gift",
    openCatalogue: "افتح الكتالوج الخاص",
    redeemFailed: "تعذّر فتح الهدية. حاول مرة أخرى بعد قليل.",
    notPaid:
      "الوصول الذي حصلت عليه هدية أو بتصريح ضيف لا يمكن تمريره لغيرك. " +
      "تظهر تصاريح الأصدقاء عندما تحصل على الوصول بنفسك: /premium",
    noAccess:
      "تصاريح الضيوف متاحة للضيوف الذين لديهم وصول إلى الكتالوج الخاص. احصل على الوصول: /premium",
    limit:
      "نفدت تصاريحك لهذا الشهر. تعود الروابط غير المفتوحة بعد " +
      `${PASS_LINK_DAYS} أيام. ويمكنك دائمًا إهداء الوصول: /gift`,
    noOpen: "لا توجد روابط غير مفتوحة.",
    planMissing: "الخطة غير موجودة. افتح /gift من جديد.",
    payOff: "الدفع غير متاح مؤقتًا. حاول مرة أخرى بعد قليل.",
    overLimit: (plan: string, stars: number) =>
      `هدية «${plan}» تكلّف ${stars} ⭐، بينما يقبل Telegram حتى ${STARS_INVOICE_MAX} ⭐ ` +
      "في الدفعة الواحدة. اكتب هنا في المحادثة وسيرتّب المدير هذه الهدية يدويًا.",
    invoiceTitle: (plan: string) =>
      `هدية · كل المدن · ${{ month: "شهر", year: "سنة" }[plan] ?? "دائم"}`,
    invoiceAbout:
      "وصول هدية إلى الكتالوج الخاص لدى TRUMP CURVES لشخص آخر. تحصل على رابط هدية، " +
      "ولا يُكشف اسم المُهدي. مشاهدة الملفات فقط، ‎18+‎.",
    invoiceAboutApp:
      "وصول هدية إلى الكتالوج الخاص لدى TRUMP CURVES لشخص آخر. يصل رابط الهدية " +
      "إلى المحادثة مع البوت، ولا يُكشف اسم المُهدي. مشاهدة الملفات فقط، ‎18+‎.",
    passFromApp: (link: string) =>
      `🎟 تصريح ضيف لمدة ${PASS_DAYS * 24} ساعة. أرسل الرابط إلى صديق، يعمل مرة واحدة:\n${link}`,
    stale: "هذه الفاتورة قديمة. افتح /gift من جديد.",
    wrongSum: "المبلغ غير صحيح. افتح /gift من جديد.",
    otherAccount: "هذه الفاتورة صادرة لحساب آخر.",
    priceChanged: "تغيّر السعر. افتح /gift من جديد لترى السعر الجديد.",
    nudge: (left: number) =>
      `🎟 يمكنك الآن دعوة أصدقائك. تصاريح الضيوف: ${left}، كل واحد منها يفتح لصديق ` +
      `الكتالوج الخاص مجانًا لمدة ${PASS_DAYS * 24} ساعة. لا نذكر اسمك أبدًا.`,
    nudgeButton: "🎟 ادعُ صديقًا",
    savedLater: "تم استلام الدفع. سيرسل لك المدير رابط الهدية شخصيًا قريبًا جدًا.",
    refunded: (stars: number) =>
      `↩︎ أُلغيت هديتك غير المفتوحة وأُعيدت ${stars} ⭐ إلى رصيدك في Telegram. لم يعد الرابط يعمل.`,
    linkLater:
      "تم استلام الدفع وحُفظت الهدية. لم يوصل Telegram الرابط: اضغط «روابطي غير المفتوحة» في /gift.",
  },
} satisfies Record<GiftLang, Record<string, unknown>>;

export async function giftMenuText(
  userId: number,
  bot?: string,
  lang: GiftLang = "ru",
): Promise<string> {
  const t = GT[lang];
  const lines = [t.menuTitle, "", t.menuAbout, "", ...t.menuRules];
  const quota = await passQuota(userId).catch(() => null);
  if (quota?.scope) {
    lines.push(
      "",
      t.passesTitle,
      t.passesAbout(esc(scopeIn(quota.scope, lang)), quota.left, quota.total),
    );
    if (bot) lines.push(t.passesInline(esc(bot)));
  } else if (quota?.blocked === "not_paid") {
    lines.push("", t.passesTitle, t.notPaid);
  }
  return lines.join("\n");
}

async function giftMenuKeyboard(userId: number, lang: GiftLang): Promise<InlineKeyboard> {
  const t = GT[lang];
  const prices = await clubPrices();
  const kb = new InlineKeyboard();
  // A gift is one invoice: plans above Telegram's Stars limit aren't gifted.
  for (const p of CLUB_PLANS.filter((p) => starsPayable(priceFor(prices, p, ALL_CITIES)))) {
    kb.text(
      t.buyButton(PLAN_LABEL[lang][p.id] ?? p.label, priceFor(prices, p, ALL_CITIES)),
      `gift:buy:${p.id}`,
    ).row();
  }
  const quota = await passQuota(userId).catch(() => null);
  if (quota?.scope && quota.left > 0) kb.text(t.passButton, "gift:pass").row();
  const open = await listOpenGifts(userId).catch(() => []);
  if (open.length) kb.text(t.mineButton(open.length), "gift:mine").row();
  return kb;
}

export async function sendGiftMenu(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  const lang = langOf(ctx);
  if (!dbAvailable()) {
    await ctx.reply(GT[lang].giftsOff);
    return;
  }
  let text: string;
  let kb: InlineKeyboard;
  try {
    [text, kb] = await Promise.all([
      giftMenuText(ctx.from.id, ctx.me.username, lang),
      giftMenuKeyboard(ctx.from.id, lang),
    ]);
  } catch (e) {
    // Prices or the gift table can't be read: say so instead of going silent.
    console.error("[gifts] menu failed:", e);
    recordBotError(e);
    await ctx.reply(GT[lang].giftsOff);
    return;
  }
  await ctx.reply(text, { parse_mode: "HTML", reply_markup: kb });
}

function linkText(kind: GiftKind, link: string, lang: GiftLang, extra?: string): string {
  const t = GT[lang];
  const lines = [
    kind === "gift" ? t.giftReady : t.passReady,
    "",
    t.forward,
    link,
    "",
    kind === "gift" ? t.giftLinkNote : t.passLinkNote,
  ];
  if (extra) lines.push(extra);
  return lines.join("\n");
}

/** The gift link to its giver, with a neutral share button. */
export async function sendGiftLink(
  ctx: Context,
  kind: GiftKind,
  code: string,
  extra?: string,
): Promise<void> {
  const lang = langOf(ctx);
  const link = giftLink(ctx.me.username, code);
  await ctx.reply(linkText(kind, link, lang, extra), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: new InlineKeyboard().url(GT[lang].shareButton, giftShareUrl(link, kind, lang)),
  });
}

/**
 * Why a link doesn't open, for this person. Someone tapping their own
 * already-opened gift again hears it is theirs, not "already opened".
 */
async function blockerText(
  reason: Blocker,
  code: string,
  userId: number,
  lang: GiftLang,
): Promise<string> {
  if (reason === "used") {
    const g = await getGift(code).catch(() => null);
    if (g?.redeemed_by === userId) return GT[lang].alreadyYours;
  }
  return GT[lang].blocker[reason];
}

/** Takes the 18+ button off a gift offer once it can't be used any more. */
async function dropOfferButton(ctx: Context): Promise<void> {
  if (!ctx.callbackQuery?.message) return;
  await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
}

/** Someone opened t.me/<bot>?start=g_<code>: show what it is and ask for 18+ first. */
async function sendGiftOffer(ctx: Context, code: string): Promise<void> {
  if (!ctx.from) return;
  const lang = langOf(ctx);
  const t = GT[lang];
  if (!dbAvailable()) {
    await ctx.reply(t.giftsOff);
    return;
  }
  const g = await getGift(code);
  const blocker =
    giftBlocker(g, ctx.from.id) ??
    (g?.kind === "pass" && !(await passGiverActive(g.giver_id)) ? "revoked" : null);
  if (blocker || !g) {
    await ctx.reply(await blockerText(blocker ?? "unknown", code, ctx.from.id, lang));
    return;
  }
  const where = esc(scopeIn(g.scope, lang));
  const what =
    g.kind === "gift"
      ? t.offerGift(PLAN_LABEL[lang][g.plan ?? ""] ?? t.days(g.days), where)
      : t.offerPass(g.days * 24, where);
  await ctx.reply([what, "", t.offerAbout, t.offerPrivacy, "", t.offerAdult].join("\n"), {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard().text(t.confirmButton, `gift:open:${code}`),
  });
}

async function thankGiver(giverId: number, kind: GiftKind, ctx: Context): Promise<void> {
  const t = GT[await storedGuestLang(giverId)];
  await sendToGuest(ctx.api, giverId, kind === "gift" ? t.thankGift : t.thankPass).catch((e) => {
    console.warn("[gifts] giver not notified:", (e as Error).message);
  });
}

async function redeem(ctx: Context, code: string, webAppUrl: string): Promise<void> {
  if (!ctx.from) return;
  const lang = langOf(ctx);
  const t = GT[lang];
  const res = await redeemGift(code, ctx.from.id, ctx.from.username ?? null);
  if (!res.ok) {
    await dropOfferButton(ctx);
    await ctx.reply(await blockerText(res.reason, code, ctx.from.id, lang));
    return;
  }
  await dropOfferButton(ctx);
  // A 48-hour pass needs the hour (and whose clock it is); a gift only the day.
  const until =
    res.kind === "pass"
      ? `${UNTIL[lang]} ${formatUntil(res.expiresAt)} (${MSK[lang]})`
      : untilText(res.expiresAt, lang);
  await ctx.reply(
    [
      t.opened(esc(scopeIn(res.scope, lang))),
      t.until(until),
      res.kind === "pass" ? t.afterPass : t.afterGift,
    ].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: webAppUrl
        ? new InlineKeyboard().webApp(t.openCatalogue, `${webAppUrl}/premium`)
        : undefined,
    },
  );
  // The giver's status grows when an invited friend becomes a guest (only a
  // person new to the agency is linked, the same rule as personal links).
  try {
    const giver = await ensureMember(res.giverId);
    await acceptReferral(ctx.from.id, giver.ref_code);
  } catch (e) {
    console.warn("[gifts] referral link skipped:", (e as Error).message);
  }
  await thankGiver(res.giverId, res.kind, ctx);
  await notifyAdmins(
    res.kind === "gift"
      ? `🎁 Подарок открыт: <code>${ctx.from.id}</code> получил доступ (${esc(scopeLabel(res.scope))}) ${untilText(res.expiresAt)}. Даритель <code>${res.giverId}</code>.`
      : `🎟 Гостевой пропуск: <code>${ctx.from.id}</code> на ${res.days * 24} ч (${esc(scopeLabel(res.scope))}). Пригласил <code>${res.giverId}</code>.`,
  ).catch(() => 0);
}

async function issuePass(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  const t = GT[langOf(ctx)];
  if (!dbAvailable()) {
    await ctx.reply(t.passesOff);
    return;
  }
  let res: Awaited<ReturnType<typeof createPass>>;
  try {
    res = await createPass(ctx.from.id);
  } catch (e) {
    console.error("[gifts] createPass failed:", e);
    recordBotError(e);
    await ctx.reply(t.passesOff);
    return;
  }
  if (!res.ok) {
    await ctx.reply(
      res.reason === "disabled"
        ? t.passesGone
        : res.reason === "no_access"
          ? t.noAccess
          : res.reason === "not_paid"
            ? t.notPaid
            : t.limit,
    );
    return;
  }
  await sendGiftLink(ctx, "pass", res.code, t.passesLeft(res.left));
}

// Club payments already confirmed with a pass nudge (a re-delivered update
// must not repeat it). Bounded: only recent re-deliveries matter.
const nudged = new Set<string>();
const NUDGED_MAX = 2000;

export function registerGifts(bot: Bot, opts: GiftOptions): void {
  // Deep links first, so the generic /start greeting doesn't bury the gift.
  bot.command("start", async (ctx, next) => {
    const arg = String(ctx.match ?? "");
    const gift = GIFT_START_RE.exec(arg);
    if (gift) {
      try {
        return await sendGiftOffer(ctx, gift[1]);
      } catch (e) {
        console.error("[gifts] offer failed:", e);
        recordBotError(e);
        return void (await ctx.reply(GT[langOf(ctx)].giftsOff));
      }
    }
    if (arg === "gift") return sendGiftMenu(ctx);
    return next();
  });
  bot.command("gift", (ctx) => sendGiftMenu(ctx));
  // Guest passes are switched off: /pass now belongs to the owner's list
  // tools only (src/bot/pass.ts). Old "create a pass" buttons explain why.

  bot.callbackQuery("gift:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendGiftMenu(ctx);
  });
  bot.callbackQuery("gift:pass", async (ctx) => {
    await ctx.answerCallbackQuery();
    await issuePass(ctx);
  });
  bot.callbackQuery("gift:mine", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!ctx.from) return;
    const t = GT[langOf(ctx)];
    if (!dbAvailable()) return void (await ctx.reply(t.giftsOff));
    const open = await listOpenGifts(ctx.from.id).catch((e) => {
      recordBotError(e);
      return null;
    });
    if (!open) return void (await ctx.reply(t.giftsOff));
    if (!open.length) return void (await ctx.reply(t.noOpen));
    for (const g of open) await sendGiftLink(ctx, g.kind, g.code);
  });
  bot.callbackQuery(/^gift:open:([a-z2-9]{10})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const t = GT[langOf(ctx)];
    if (!dbAvailable()) return void (await ctx.reply(t.giftsOff));
    try {
      await redeem(ctx, (ctx.match as RegExpMatchArray)[1], opts.webAppUrl);
    } catch (e) {
      console.error("[gifts] redeem failed:", e);
      recordBotError(e);
      await ctx.reply(t.redeemFailed);
    }
  });
  bot.callbackQuery(/^gift:buy:([a-z]+)$/, async (ctx) => {
    const lang = langOf(ctx);
    const t = GT[lang];
    const plan = offeredPlan((ctx.match as RegExpMatchArray)[1]);
    if (!plan || !ctx.from) return ctx.answerCallbackQuery({ text: t.planMissing });
    if (!dbAvailable()) return ctx.answerCallbackQuery({ text: t.payOff, show_alert: true });
    let stars: number;
    try {
      stars = priceFor(await clubPrices(), plan, ALL_CITIES);
    } catch (e) {
      console.error("[gifts] prices unavailable:", e);
      recordBotError(e);
      return ctx.answerCallbackQuery({ text: t.payOff, show_alert: true });
    }
    await ctx.answerCallbackQuery();
    const label = PLAN_LABEL[lang][plan.id] ?? plan.label;
    if (!starsPayable(stars)) {
      await ctx.reply(t.overLimit(label, stars));
      return;
    }
    const title = t.invoiceTitle(plan.id);
    await ctx.replyWithInvoice(
      title,
      t.invoiceAbout,
      encodeGiftPayload(plan, ctx.from.id, stars),
      "XTR",
      [{ label: title, amount: stars }],
    );
  });

  // Registered before the club handlers: gift invoices are answered here,
  // everything else passes through untouched.
  bot.on("pre_checkout_query", async (ctx, next) => {
    const q = ctx.preCheckoutQuery;
    if (!isGiftPayload(q.invoice_payload)) return next();
    const t = GT[guestLocale(q.from.language_code)];
    const p = parseGiftPayload(q.invoice_payload);
    let error: string | null = null;
    try {
      if (!p) error = t.stale;
      else if (!dbAvailable()) error = t.payOff;
      else if (q.currency !== "XTR" || q.total_amount !== p.stars) error = t.wrongSum;
      else if (p.userId !== q.from.id) error = t.otherAccount;
      else if (priceFor(await clubPrices(), p.plan, ALL_CITIES) !== p.stars) {
        error = t.priceChanged;
      }
    } catch (e) {
      // Telegram cancels the payment if it gets no answer within 10 seconds,
      // so a failed price check still answers, with a clear "try later".
      console.error("[gifts] pre-checkout check failed:", e);
      recordBotError(e);
      error = t.payOff;
    }
    try {
      await (error
        ? ctx.answerPreCheckoutQuery(false, { error_message: error })
        : ctx.answerPreCheckoutQuery(true));
    } catch (e) {
      console.error("[gifts] answerPreCheckoutQuery failed:", e);
      recordBotError(e);
    }
  });

  bot.on("message:successful_payment", async (ctx, next) => {
    const sp = ctx.message.successful_payment;
    const t = GT[langOf(ctx)];
    if (!isGiftPayload(sp.invoice_payload)) {
      await next();
      // A guest who just paid for access learns they can invite friends.
      const club = parsePayload(sp.invoice_payload) ?? parsePartPayload(sp.invoice_payload);
      if (club && !nudged.has(sp.telegram_payment_charge_id) && dbAvailable()) {
        if (nudged.size >= NUDGED_MAX) nudged.clear();
        nudged.add(sp.telegram_payment_charge_id);
        const quota = await passQuota(ctx.from.id).catch(() => null);
        if (quota?.scope && quota.left > 0) {
          await ctx
            .reply(t.nudge(quota.left), {
              reply_markup: new InlineKeyboard().text(t.nudgeButton, "gift:pass"),
            })
            .catch(() => undefined);
        }
      }
      return;
    }
    const p = parseGiftPayload(sp.invoice_payload);
    const from = ctx.from;
    if (!p || sp.currency !== "XTR" || sp.total_amount !== p.stars || p.userId !== from.id) {
      console.error("[gifts] successful_payment with unknown payload:", sp.invoice_payload);
      await notifyAdmins(
        `⚠️ Оплата подарка с неизвестным счётом от <code>${from.id}</code>: ${sp.total_amount} ` +
          `${esc(sp.currency)}\n<code>${esc(sp.telegram_payment_charge_id)}</code>`,
      );
      // The guest paid: they hear that a person will sort it out, not silence.
      await ctx.reply(t.savedLater).catch(() => undefined);
      return;
    }
    let res: Awaited<ReturnType<typeof recordGiftPurchase>>;
    try {
      res = await recordGiftPurchase({
        buyerId: from.id,
        plan: p.plan,
        stars: sp.total_amount,
        chargeId: sp.telegram_payment_charge_id,
      });
    } catch (e) {
      console.error("[gifts] recordGiftPurchase failed:", e);
      recordBotError(e);
      await notifyAdmins(
        `❗️ Оплата подарка получена, но НЕ сохранена. Покупатель <code>${from.id}</code>, ` +
          `${sp.total_amount} ⭐, код <code>${esc(sp.telegram_payment_charge_id)}</code>.`,
      );
      await ctx.reply(t.savedLater);
      return;
    }
    if (res.duplicate) return;
    try {
      await sendGiftLink(ctx, "gift", res.code);
    } catch (e) {
      console.error("[gifts] gift link not delivered:", e);
      recordBotError(e);
      // The gift is saved; point the buyer to where the link waits for them.
      await ctx.reply(t.linkLater).catch(() => undefined);
    }
    await notifyAdmins(
      [
        "🎁 <b>Куплен подарок</b>",
        `Покупатель: ${from.username ? "@" + esc(from.username) : esc(from.first_name)} (<code>${from.id}</code>)`,
        `Все города · ${PLAN_LABEL.ru[p.plan.id]} · ${sp.total_amount} ⭐`,
        `Код оплаты: <code>${esc(sp.telegram_payment_charge_id)}</code>`,
      ].join("\n"),
    ).catch(() => 0);
  });

  bot.on("message:refunded_payment", async (ctx, next) => {
    const rp = ctx.message.refunded_payment;
    if (!isGiftPayload(rp.invoice_payload)) return next();
    if (!dbAvailable()) return;
    try {
      const r = await markGiftRefunded(rp.telegram_payment_charge_id);
      if (!r.found) return;
      await notifyAdmins(
        `↩︎ Возврат подарка ${rp.total_amount} ⭐ от <code>${ctx.from?.id ?? "?"}</code>. ` +
          (r.wasRedeemed
            ? "Подарок уже был открыт: доступ у получателя остаётся, проверьте вручную."
            : "Ссылка отменена.") +
          `\nКод оплаты: <code>${esc(rp.telegram_payment_charge_id)}</code>`,
      );
    } catch (e) {
      console.error("[gifts] refund not applied:", e);
      recordBotError(e);
    }
  });

  // Managers: gifts and passes at a glance; refund an unopened gift by its code.
  bot.command("gifts", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id)) return next();
    if (!hasPerm(ctx.from!.id, "placement")) return ctx.reply("Нет прав на это действие.");
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const s = await giftStats(30);
    await ctx.reply(
      [
        "<b>🎁 Подарки и пропуска, 30 дней</b>",
        `Куплено подарков: ${s.sold} · ${s.stars} ⭐ · открыто: ${s.giftsRedeemed}`,
        `Гостевых пропусков выдано: ${s.passesIssued} · активировано: ${s.passesRedeemed}`,
        `Гостей по пропуску, которые потом оплатили доступ: ${s.passesConverted}`,
        "",
        "Пропусков в месяц на гостя: /set gift_passes_per_month 3 (0 отключает)",
        "Вернуть неоткрытый подарок: /giftrefund &lt;код из ссылки&gt;",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });
  bot.command("giftrefund", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id)) return next();
    // Money goes back only by the owner's decision, as with /refund.
    if (!isOwnerId(ctx.from?.id)) return ctx.reply("Возврат делает только владелец.");
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const code = ctx.match?.toString().trim().replace(/^.*g_/, "") ?? "";
    if (!/^[a-z2-9]{10}$/.test(code)) {
      return ctx.reply("Укажите код или ссылку подарка: /giftrefund &lt;код из ссылки&gt;", {
        parse_mode: "HTML",
      });
    }
    const g = await claimGiftForRefund(code);
    if (!g?.charge_id) {
      const known = await getGift(code);
      return ctx.reply(
        known?.status === "redeemed"
          ? "Подарок уже открыт, вернуть нельзя."
          : known?.status === "refunded"
            ? "Уже возвращён."
            : known?.kind === "pass"
              ? "Это гостевой пропуск: он бесплатный, возвращать нечего."
              : "Неоткрытый подарок с таким кодом не найден.",
      );
    }
    try {
      await ctx.api.refundStarPayment(g.giver_id, g.charge_id);
    } catch (e) {
      await reopenGift(g.code);
      return ctx.reply(`Telegram отклонил возврат: ${(e as Error).message}`);
    }
    // The buyer learns where their Stars went (and that the link is dead now).
    const told = await sendToGuest(
      ctx.api,
      g.giver_id,
      GT[await storedGuestLang(g.giver_id)].refunded(g.stars ?? 0),
    ).then(
      () => true,
      () => false,
    );
    await ctx.reply(
      `↩︎ Возвращено ${g.stars ?? "?"} ⭐, ссылка-подарок отменена.` +
        (told ? " Покупатель уведомлён." : " Покупателю написать не удалось."),
    );
  });
}
