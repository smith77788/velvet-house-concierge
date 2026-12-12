import { canonicalSharedAppUrl } from "@/lib/shared-app-url";
import { InlineKeyboard, type Bot } from "grammy";
import type { InlineQueryResult } from "grammy/types";
import { createHash } from "node:crypto";
import { dbAvailable, getSettings, sql } from "@/server/db";
import { vanishTimerOf } from "@/server/vanish";
import { ensureMember, loyaltyState } from "@/server/loyalty";
import { giftLink, listOpenGifts } from "@/server/gifts";
import { guestLocale } from "@/server/inquiry";
import { getSavedPost, SAVED_CODE_RE } from "@/server/saved-posts";
import { CITIES, cityName } from "@/lib/cities";
import { priceGuideLabel, priceGuideOf } from "@/lib/price-guide";
import { isTopNow } from "@/lib/profile-top";
import { citiesOf, cityCounts, loadDeck, type BrowseCard } from "./browse";
import { recordBotError } from "./status";
import { CHANNEL_POSTS } from "./channel-posts";
import { fillPostPrices, postCopy, postPricesFrom, type PostPrices } from "@/lib/channel-post-copy";
import { withPostMarker } from "@/lib/post-marker";
import { pickedId } from "@/lib/share-menu";

// Inline mode: in any Telegram chat a guest types @<bot> and, without leaving
// the conversation, sends a friend something that sells better than a link.
// Results are a readable LIST (article type): every row shows a thumbnail, a
// title and a line of detail, so the sender knows what they are picking — not
// a wall of captionless faces. A profile or invite still goes out looking like
// a photo message: its image rides a large link preview above the text.
// • a recommendation in three tones, carrying the guest's referral link;
// • profiles: the top right now, or found by a rich query — city, name,
//   language, age («до 30», «25-30», «28 лет»), «свободна», «топ», «новые»,
//   «выезд», «высокая», or free words matched across interests and details
//   (combinable: «москва английский до 30 свободна»). Every button carries
//   the sender's referral (?start=rp_<ref>_<profile>);
// • menu cards, each a clean text line with a selling or useful message: a city
//   picker (?start=rb_<ref>_<city>), the closed catalogue, the taste match,
//   the services, the guest's own unopened gifts, a status card, «вечер одной
//   фразой», FAQ, privacy, the anti-fake check and the card for models.
// • The private console: the button above the results shows the guest their
//   own request status and opens their room in the Mini App. Inline results
//   are visible only to the person typing.
// Only the public catalogue (published, not private) ever leaves the app.
// Guest passes were removed for good (abuse): old pass cards only explain that.
// Requires inline mode to be switched on for the bot in @BotFather (/setinline).

type Lang = "ru" | "en" | "ar";
type Availability = "available" | "limited" | "unavailable";

/** Old guest-pass cards still in chats: «ip:<giver>:<sig>». */
const OLD_PASS_RE = /^ip:(\d{1,20}):([0-9a-f]{12})$/;

/** Profiles per page of inline results (Telegram allows 50 results per answer). */
export const PAGE = 20;
/** Profiles on the empty query, under the recommendation. */
const HOME_PROFILES = 6;

export const IT = {
  ru: {
    rec: [
      {
        title: "✦ Рекомендация с фото анкет",
        desc: "Элегантно: коллаж из анкет и ваша личная ссылка, ваш статус растёт",
        card:
          "✦ <b>Делюсь находкой, которая стоит вашего вечера</b>\n\n" +
          "Закрытый консьерж-сервис: анкеты с настоящими фото, подтверждение вживую, " +
          "полная конфиденциальность. Всё прямо в Telegram, без звонков и лишних вопросов.\n\n" +
          "🎁 По этой ссылке консьерж уделит вашему первому запросу особое внимание.\n<i>18+</i>",
      },
      {
        title: "🔥 Коротко и дерзко",
        desc: "Для друга, который не любит длинных сообщений",
        card:
          "🔥 <b>Посмотри, какие тут девушки</b>\n\n" +
          "Живые фото, свободные сегодня, всё анонимно и прямо в Telegram. Жми 👇\n<i>18+</i>",
      },
      {
        title: "🥂 Для особого вечера",
        desc: "Ужин, поездка, событие: консьерж соберёт всё под ключ",
        card:
          "🥂 <b>Для особого вечера</b>\n\n" +
          "Спутница, ресторан, поездка, детали: консьерж соберёт всё под ключ и не задаст лишних вопросов. " +
          "Конфиденциальность прежде всего.\n\n🎁 По этой ссылке первый запрос получит особое внимание.\n<i>18+</i>",
      },
      {
        title: "💎 Закрытый круг",
        desc: "Намёк на VIP-доступ: статусно и интригующе",
        card:
          "💎 <b>Есть доступ, которого нет в открытом каталоге</b>\n\n" +
          "ТОП-модели и медийные лица — только для своих. Тихо, статусно, без лишних глаз.\n<i>18+</i>",
      },
      {
        title: "✈️ Спутница в поездку",
        desc: "Для тех, кто часто в разъездах",
        card:
          "✈️ <b>Летите в Дубай или Москву?</b>\n\n" +
          "Обаятельная спутница рядом, а все детали берёт на себя консьерж. Конфиденциально.\n<i>18+</i>",
      },
      {
        title: "✅ Только настоящие",
        desc: "Про доверие: реальные фото и проверка",
        card:
          "✅ <b>Здесь только проверенные анкеты</b>\n\n" +
          "Реальные фото и подтверждение вживую — никаких подделок. Прямо в Telegram.\n<i>18+</i>",
      },
    ],
    browse: "📸 Анкеты с фото",
    catalogue: "✦ Смотреть анкеты",
    premiumBtn: "💎 Закрытый каталог",
    profileDesc: (where: string, avail: string) => `${where} · ${avail}`,
    avail: { available: "🟢 Свободна сегодня", limited: "🕐 По записи", unavailable: "⚪ Занята" },
    top: "✦ ТОП",
    proofs: (n: number) => `🎥 Подтвердила себя вживую: ${n} раз(а) за месяц`,
    profileCta: "Больше фото, детали и свободное время по кнопке ниже 👇",
    profileBtn: "✦ Смотреть анкету",
    moreIn: (city: string) => `📸 Ещё анкеты · ${city}`,
    moreAll: "📸 Ещё анкеты",
    cityAllTitle: (city: string, n: number) => `🏙 Все анкеты · ${city} (${n})`,
    cityAllDesc: "Отправить карточку города: друг листает анкеты прямо в чате",
    cityAllCard: (city: string, n: number) =>
      `🏙 <b>${city}: ${n} анкет с фото</b>\n\nЛистайте прямо в Telegram, всё конфиденциально.\n<i>18+</i>`,
    citiesTitle: "🏙 Анкеты по городам",
    citiesDesc:
      "Наберите город, имя, язык, возраст (до 30, 25-30), «свободна», «топ», «новые» или «выезд»",
    citiesCard:
      "🏙 <b>Анкеты с фото по городам</b>\n\nВыберите город и листайте прямо в чате. Конфиденциально, 18+.",
    allCities: (n: number) => `Все города · ${n}`,
    premiumTitle: "💎 Закрытый каталог",
    premiumDesc: "ТОП-модели, медийные личности и блогеры, которых нет в открытом доступе",
    premiumCard:
      "💎 <b>Закрытый каталог</b>\n\n" +
      "ТОП-модели, медийные личности и блогеры, которых нет в открытом доступе. " +
      "Только для своих, строго конфиденциально.\n<i>18+</i>",
    premiumOpen: "💎 Как попасть",
    giftTitle: "🎁 Отправить мой подарок",
    giftDesc: (until: string) => `Неоткрытый подарок · ссылка действует до ${until}`,
    giftCard:
      "🎁 <b>Для вас подарок</b>\n\nОткройте его по кнопке ниже. Ссылка срабатывает один раз.\n<i>18+</i>",
    giftOpen: "🎁 Открыть подарок",
    giftBuyTitle: "🎁 Подарить доступ другу",
    giftBuyDesc: "Анонимный подарок: закрытый каталог для друга, имя дарителя скрыто",
    giftBuyCard:
      "🎁 <b>Хотите сделать подарок без имени?</b>\n\n" +
      "Доступ к закрытому каталогу для друга: он не узнает, от кого подарок.\n<i>18+</i>",
    giftBuyBtn: "🎁 Выбрать подарок",
    statusTitle: (level: string) => `🎖 Мой статус: ${level}`,
    statusDesc: "Похвастаться статусом и позвать друга по личной ссылке",
    statusCard: (level: string) =>
      `🎖 <b>У меня статус ${level} в закрытом консьерж-клубе</b>\n\n` +
      "Присоединяйтесь по моей ссылке: консьерж уделит вашему первому запросу особое внимание.\n<i>18+</i>",
    statusBtn: "✦ Присоединиться",
    eveningTitle: "🌙 Вечер одной фразой",
    eveningDesc: "Друг описывает вечер одной фразой, консьерж подбирает всё сам",
    eveningCard:
      "🌙 <b>Опишите идеальный вечер одной фразой</b>\n\n" +
      "Консьерж подберёт спутницу, место и время сам. Конфиденциально.\n<i>18+</i>",
    eveningBtn: "🌙 Описать вечер",
    checkTitle: "✅ Как отличить нас от подделок",
    checkDesc: "Проверка контакта, ссылки или карты в официальном сервисе",
    checkCard:
      "✅ <b>Проверьте, что это действительно мы</b>\n\n" +
      "Если вам пишут от нашего имени, проверьте контакт, ссылку или номер карты: это займёт секунду.",
    checkBtn: "✅ Проверить",
    joinTitle: "💼 Для моделей и агентств",
    joinDesc: "Разместить анкету в каталоге: модерация и оплата в Telegram",
    joinCard:
      "💼 <b>Модели и агентства</b>\n\n" +
      "Разместите анкету в нашем каталоге: модерация, продвижение в ТОП и оплата прямо в Telegram.",
    joinBtn: "💼 Разместить анкету",
    servicesTitle: "🥂 Что устроит консьерж",
    servicesDesc: "Ужин, поездка, сопровождение на событие — всё под ключ",
    servicesCard:
      "🥂 <b>Консьерж устроит вечер под ключ</b>\n\n" +
      "Спутница на ужин, поездку или событие, трансфер, стол, детали — вы называете, мы собираем. " +
      "Без лишних вопросов, полная конфиденциальность.\n<i>18+</i>",
    servicesBtn: "🥂 Смотреть услуги",
    matchTitle: "🎯 Подбор под ваш вкус",
    matchDesc: "Ответьте на пару вопросов — консьерж подберёт спутниц",
    matchCard:
      "🎯 <b>Подберём спутниц под ваш вкус</b>\n\n" +
      "Пара вопросов о городе, вечере и предпочтениях — и консьерж предложит подходящие анкеты лично вам.\n<i>18+</i>",
    matchBtn: "🎯 Пройти подбор",
    faqTitle: "💬 Как это работает",
    faqDesc: "Коротко и честно: доступ, оплата, приватность, встречи",
    faqCard:
      "💬 <b>Как это работает</b>\n\n" +
      "Коротко и честно: как получить доступ, как устроены оплата и встречи, что с приватностью. " +
      "Все ответы — в одном месте.\n<i>18+</i>",
    faqBtn: "💬 Открыть ответы",
    guaranteeTitle: "🔒 Приватность и безопасность",
    guaranteeDesc: "Анонимность, проверка анкет вживую, никаких следов",
    guaranteeCard:
      "🔒 <b>Приватность прежде всего</b>\n\n" +
      "Анонимная переписка, анкеты с подтверждением вживую, никаких данных на стороне. " +
      "Мы бережём и ваше имя, и ваш вечер.\n<i>18+</i>",
    guaranteeBtn: "🔒 Как мы защищаем вас",
    nothingTitle: "Ничего не нашли",
    nothingDesc: "Попробуйте город, имя, язык, возраст, «свободна», «топ», «новые» или «выезд»",
    openBot: "Открыть бота",
    oldPass: "Гостевые пропуска больше не действуют. Откройте бота, чтобы посмотреть анкеты.",
  },
  en: {
    rec: [
      {
        title: "✦ Recommendation with profile photos",
        desc: "Elegant: a collage of profiles and your personal link; your status grows",
        card:
          "✦ <b>Sharing a find worth your evening</b>\n\n" +
          "A private concierge service: profiles with real photos, live verification, " +
          "complete discretion. All inside Telegram, no calls and no needless questions.\n\n" +
          "🎁 Through this link the concierge takes special care of your first request.\n<i>18+</i>",
      },
      {
        title: "🔥 Short and bold",
        desc: "For a friend who hates long messages",
        card:
          "🔥 <b>Look at the girls here</b>\n\n" +
          "Real photos, available tonight, anonymous and right inside Telegram. Tap 👇\n<i>18+</i>",
      },
      {
        title: "🥂 For a special evening",
        desc: "Dinner, a trip, an event: the concierge arranges everything",
        card:
          "🥂 <b>For a special evening</b>\n\n" +
          "A companion, a restaurant, a trip, the details: the concierge arranges it all, no needless questions. " +
          "Discretion first.\n\n🎁 Through this link your first request gets special care.\n<i>18+</i>",
      },
    ],
    browse: "📸 Profiles with photos",
    catalogue: "✦ See the profiles",
    premiumBtn: "💎 Private catalogue",
    profileDesc: (where: string, avail: string) => `${where} · ${avail}`,
    avail: {
      available: "🟢 Available today",
      limited: "🕐 By appointment",
      unavailable: "⚪ Busy",
    },
    top: "✦ TOP",
    proofs: (n: number) =>
      `🎥 Proved she is real on video: ${n} ${n === 1 ? "time" : "times"} this month`,
    profileCta: "More photos, details and free time behind the button 👇",
    profileBtn: "✦ See the profile",
    moreIn: (city: string) => `📸 More profiles · ${city}`,
    moreAll: "📸 More profiles",
    cityAllTitle: (city: string, n: number) => `🏙 All profiles · ${city} (${n})`,
    cityAllDesc: "Send the city card: your friend leafs through profiles right in the chat",
    cityAllCard: (city: string, n: number) =>
      `🏙 <b>${city}: ${n} profiles with photos</b>\n\nLeaf through them right in Telegram, fully discreet.\n<i>18+</i>`,
    citiesTitle: "🏙 Profiles by city",
    citiesDesc:
      "Type a city, a name, a language, an age (under 30, 25-30), “free”, “top”, “new” or “travel”",
    citiesCard:
      "🏙 <b>Profiles with photos by city</b>\n\nPick a city and leaf through right in the chat. Discreet, 18+.",
    allCities: (n: number) => `All cities · ${n}`,
    premiumTitle: "💎 Private catalogue",
    premiumDesc: "Top models, public figures and influencers who are not in the open catalogue",
    premiumCard:
      "💎 <b>Private catalogue</b>\n\n" +
      "Top models, public figures and influencers who are not in the open catalogue. " +
      "Insiders only, strictly confidential.\n<i>18+</i>",
    premiumOpen: "💎 How to get in",
    giftTitle: "🎁 Send my gift",
    giftDesc: (until: string) => `Unopened gift · link valid until ${until}`,
    giftCard:
      "🎁 <b>A gift for you</b>\n\nOpen it with the button below. The link works once.\n<i>18+</i>",
    giftOpen: "🎁 Open the gift",
    giftBuyTitle: "🎁 Give a friend access",
    giftBuyDesc: "An anonymous gift: the private catalogue for a friend, your name stays hidden",
    giftBuyCard:
      "🎁 <b>Want to give an anonymous gift?</b>\n\n" +
      "Private catalogue access for a friend: they won't know who it's from.\n<i>18+</i>",
    giftBuyBtn: "🎁 Choose a gift",
    statusTitle: (level: string) => `🎖 My status: ${level}`,
    statusDesc: "Show off your status and invite a friend with your link",
    statusCard: (level: string) =>
      `🎖 <b>I'm a ${level} member of a private concierge club</b>\n\n` +
      "Join through my link: the concierge will take special care of your first request.\n<i>18+</i>",
    statusBtn: "✦ Join",
    eveningTitle: "🌙 An evening in one sentence",
    eveningDesc: "Your friend describes the evening, the concierge arranges the rest",
    eveningCard:
      "🌙 <b>Describe your perfect evening in one sentence</b>\n\n" +
      "The concierge picks the companion, the place and the time. Discreet.\n<i>18+</i>",
    eveningBtn: "🌙 Describe the evening",
    checkTitle: "✅ How to tell us from fakes",
    checkDesc: "Check a contact, link or card with the official service",
    checkCard:
      "✅ <b>Make sure it's really us</b>\n\n" +
      "If someone writes on our behalf, check their contact, link or card number: it takes a second.",
    checkBtn: "✅ Check",
    joinTitle: "💼 For models and agencies",
    joinDesc: "Place a profile in the catalogue: moderation and payment in Telegram",
    joinCard:
      "💼 <b>Models and agencies</b>\n\n" +
      "Place a profile in our catalogue: moderation, promotion to the top and payment right in Telegram.",
    joinBtn: "💼 Place a profile",
    servicesTitle: "🥂 What the concierge arranges",
    servicesDesc: "Dinner, a trip, a companion for an event — all turnkey",
    servicesCard:
      "🥂 <b>The concierge arranges your evening turnkey</b>\n\n" +
      "A companion for dinner, a trip or an event, the transfer, the table, the details — you name it, we arrange it. " +
      "No needless questions, complete discretion.\n<i>18+</i>",
    servicesBtn: "🥂 See the services",
    matchTitle: "🎯 Matched to your taste",
    matchDesc: "Answer a few questions and the concierge picks companions",
    matchCard:
      "🎯 <b>We'll match companions to your taste</b>\n\n" +
      "A few questions about the city, the evening and your preferences, and the concierge offers profiles chosen for you.\n<i>18+</i>",
    matchBtn: "🎯 Start matching",
    faqTitle: "💬 How it works",
    faqDesc: "Short and honest: access, payment, privacy, meetings",
    faqCard:
      "💬 <b>How it works</b>\n\n" +
      "Short and honest: how to get access, how payment and meetings work, what about privacy. " +
      "All the answers in one place.\n<i>18+</i>",
    faqBtn: "💬 Open the answers",
    guaranteeTitle: "🔒 Privacy and safety",
    guaranteeDesc: "Anonymity, live-verified profiles, no traces",
    guaranteeCard:
      "🔒 <b>Privacy first</b>\n\n" +
      "Anonymous chat, live-verified profiles, no data kept on the side. " +
      "We protect your name and your evening alike.\n<i>18+</i>",
    guaranteeBtn: "🔒 How we protect you",
    nothingTitle: "Nothing found",
    nothingDesc: "Try a city, a name, a language, an age, “free”, “top”, “new” or “travel”",
    openBot: "Open the bot",
    oldPass: "Guest passes are no longer valid. Open the bot to see the profiles.",
  },
  ar: {
    rec: [
      {
        title: "✦ توصية مع صور الملفات",
        desc: "بأناقة: صور من الملفات ورابطك الشخصي، ومستواك يرتفع",
        card:
          "✦ <b>أشاركك اكتشافًا يستحق أمسيتك</b>\n\n" +
          "خدمة كونسيرج خاصة: ملفات بصور حقيقية، تحقق مباشر، وسرية تامة. كل شيء داخل تيليجرام دون مكالمات.\n\n" +
          "🎁 عبر هذا الرابط سيولي الكونسيرج طلبك الأول عناية خاصة.\n<i>‎18+‎</i>",
      },
      {
        title: "🔥 باختصار",
        desc: "لصديق لا يحب الرسائل الطويلة",
        card: "🔥 <b>انظر إلى الفتيات هنا</b>\n\nصور حقيقية، متاحات الليلة، بسرية داخل تيليجرام. اضغط 👇\n<i>‎18+‎</i>",
      },
      {
        title: "🥂 لأمسية خاصة",
        desc: "عشاء، رحلة، مناسبة: الكونسيرج يرتب كل شيء",
        card:
          "🥂 <b>لأمسية خاصة</b>\n\nرفيقة، مطعم، رحلة، تفاصيل: الكونسيرج يرتب كل شيء بسرية تامة.\n\n" +
          "🎁 عبر هذا الرابط يحظى طلبك الأول بعناية خاصة.\n<i>‎18+‎</i>",
      },
    ],
    browse: "📸 ملفات بالصور",
    catalogue: "✦ شاهد الملفات",
    premiumBtn: "💎 الكتالوج الخاص",
    profileDesc: (where: string, avail: string) => `${where} · ${avail}`,
    avail: { available: "🟢 متاحة اليوم", limited: "🕐 بموعد مسبق", unavailable: "⚪ مشغولة" },
    top: "✦ مميّزة",
    proofs: (n: number) => `🎥 أثبتت أنها حقيقية بالفيديو: ${n} مرة هذا الشهر`,
    profileCta: "مزيد من الصور والتفاصيل والأوقات المتاحة عبر الزر 👇",
    profileBtn: "✦ شاهد الملف",
    moreIn: (city: string) => `📸 ملفات أخرى · ${city}`,
    moreAll: "📸 ملفات أخرى",
    cityAllTitle: (city: string, n: number) => `🏙 كل الملفات · ${city} (${n})`,
    cityAllDesc: "أرسل بطاقة المدينة: يتصفح صديقك الملفات داخل المحادثة",
    cityAllCard: (city: string, n: number) =>
      `🏙 <b>${city}: ${n} ملفًا بالصور</b>\n\nتصفّحها داخل تيليجرام بسرية تامة.\n<i>‎18+‎</i>`,
    citiesTitle: "🏙 الملفات حسب المدينة",
    citiesDesc: "اكتب مدينة أو اسمًا أو لغة أو العمر أو «متاحة» أو «مميزة» أو «جديدة» أو «سفر»",
    citiesCard:
      "🏙 <b>ملفات بالصور حسب المدينة</b>\n\nاختر مدينة وتصفّح داخل المحادثة. بسرية، ‎18+‎.",
    allCities: (n: number) => `كل المدن · ${n}`,
    premiumTitle: "💎 الكتالوج الخاص",
    premiumDesc: "عارضات مميزات وشخصيات معروفة غير موجودات في الكتالوج المفتوح",
    premiumCard:
      "💎 <b>الكتالوج الخاص</b>\n\nعارضات مميزات وشخصيات معروفة غير موجودات في الكتالوج المفتوح. بسرية تامة.\n<i>‎18+‎</i>",
    premiumOpen: "💎 كيف أنضم",
    giftTitle: "🎁 أرسل هديتي",
    giftDesc: (until: string) => `هدية لم تُفتح · الرابط صالح حتى ${until}`,
    giftCard: "🎁 <b>هدية لك</b>\n\nافتحها بالزر أدناه. الرابط يعمل مرة واحدة.\n<i>‎18+‎</i>",
    giftOpen: "🎁 افتح الهدية",
    giftBuyTitle: "🎁 أهدِ صديقًا الوصول",
    giftBuyDesc: "هدية مجهولة: الكتالوج الخاص لصديق دون ذكر اسمك",
    giftBuyCard:
      "🎁 <b>هل تريد إهداء هدية مجهولة؟</b>\n\nوصول إلى الكتالوج الخاص لصديق دون أن يعرف من أهداه.\n<i>‎18+‎</i>",
    giftBuyBtn: "🎁 اختر هدية",
    statusTitle: (level: string) => `🎖 مستواي: ${level}`,
    statusDesc: "شارك مستواك وادعُ صديقًا برابطك",
    statusCard: (level: string) =>
      `🎖 <b>مستواي ${level} في نادي كونسيرج خاص</b>\n\nانضم عبر رابطي: سيولي الكونسيرج طلبك الأول عناية خاصة.\n<i>‎18+‎</i>`,
    statusBtn: "✦ انضم",
    eveningTitle: "🌙 أمسية بجملة واحدة",
    eveningDesc: "يصف صديقك الأمسية والكونسيرج يرتب الباقي",
    eveningCard:
      "🌙 <b>صف أمسيتك المثالية بجملة واحدة</b>\n\nالكونسيرج يختار الرفيقة والمكان والوقت. بسرية.\n<i>‎18+‎</i>",
    eveningBtn: "🌙 صف الأمسية",
    checkTitle: "✅ كيف تميّزنا عن المزيفين",
    checkDesc: "تحقق من جهة اتصال أو رابط أو بطاقة عبر الخدمة الرسمية",
    checkCard:
      "✅ <b>تأكد أنه نحن فعلًا</b>\n\nإذا راسلك أحد باسمنا، تحقق من جهة الاتصال أو الرابط أو البطاقة في ثانية.",
    checkBtn: "✅ تحقّق",
    joinTitle: "💼 للعارضات والوكالات",
    joinDesc: "أضف ملفًا إلى الكتالوج: مراجعة ودفع داخل تيليجرام",
    joinCard:
      "💼 <b>العارضات والوكالات</b>\n\nأضف ملفك إلى الكتالوج: مراجعة وترويج ودفع داخل تيليجرام.",
    joinBtn: "💼 أضف ملفًا",
    servicesTitle: "🥂 ما يرتبه الكونسيرج",
    servicesDesc: "عشاء، رحلة، مرافقة في مناسبة — كل شيء جاهز",
    servicesCard:
      "🥂 <b>الكونسيرج يرتب أمسيتك بالكامل</b>\n\n" +
      "رفيقة لعشاء أو رحلة أو مناسبة، التنقل، الحجز، التفاصيل — أنت تطلب ونحن نرتب. بسرية تامة ودون أسئلة.\n<i>‎18+‎</i>",
    servicesBtn: "🥂 شاهد الخدمات",
    matchTitle: "🎯 اختيار يناسب ذوقك",
    matchDesc: "أجب عن بضعة أسئلة ليختار الكونسيرج الرفيقات",
    matchCard:
      "🎯 <b>سنختار رفيقات تناسب ذوقك</b>\n\nبضعة أسئلة عن المدينة والأمسية وتفضيلاتك، ويقترح الكونسيرج ملفات مختارة لك.\n<i>‎18+‎</i>",
    matchBtn: "🎯 ابدأ الاختيار",
    faqTitle: "💬 كيف يعمل هذا",
    faqDesc: "باختصار وصدق: الوصول، الدفع، الخصوصية، اللقاءات",
    faqCard:
      "💬 <b>كيف يعمل هذا</b>\n\nباختصار وصدق: كيف تحصل على الوصول، وكيف يتم الدفع واللقاءات، وماذا عن الخصوصية. كل الإجابات في مكان واحد.\n<i>‎18+‎</i>",
    faqBtn: "💬 افتح الإجابات",
    guaranteeTitle: "🔒 الخصوصية والأمان",
    guaranteeDesc: "سرية، ملفات موثّقة مباشرة، دون أي أثر",
    guaranteeCard:
      "🔒 <b>الخصوصية أولًا</b>\n\nمحادثة مجهولة، ملفات موثّقة مباشرة، ولا بيانات محفوظة. نحمي اسمك وأمسيتك معًا.\n<i>‎18+‎</i>",
    guaranteeBtn: "🔒 كيف نحميك",
    nothingTitle: "لا نتائج",
    nothingDesc: "جرّب مدينة أو اسمًا أو لغة أو العمر أو «متاحة» أو «مميزة» أو «جديدة» أو «سفر»",
    openBot: "افتح البوت",
    oldPass: "لم تعد تصاريح الضيوف صالحة. افتح البوت لمشاهدة الملفات.",
  },
} satisfies Record<Lang, unknown>;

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

// ---------- the query ----------

export type Topic =
  | "recommend"
  | "premium"
  | "gift"
  | "status"
  | "evening"
  | "check"
  | "join"
  | "cities"
  | "services"
  | "match"
  | "faq"
  | "guarantee";

export type InlineIntent = {
  city: string | null;
  free: boolean;
  top: boolean;
  fresh: boolean;
  topic: Topic | null;
  /** Languages the companion must speak (stored in Russian on the profile). */
  langs: string[];
  /** Ready to travel to another city / abroad. */
  travel: boolean;
  /** Age bounds the guest typed ("до 30", "от 25", "25-30", "28 лет"). */
  ageMin: number | null;
  ageMax: number | null;
  /** Model height (≥ TALL_CM). */
  tall: boolean;
  /** Free words left over: matched across the whole profile, not just the name. */
  name: string;
};

const FLAG_WORDS: Record<"free" | "top" | "fresh", string[]> = {
  free: ["свобод", "сейчас", "сегодня", "free", "now", "today", "availab", "متاح"],
  top: ["топ", "top", "лучш", "best", "мисс", "مميز"],
  fresh: ["нов", "new", "fresh", "جديد"],
};

/** Query stems → a language stored on profiles (profiles keep it in Russian). */
const LANG_WORDS: { canon: string; stems: string[] }[] = [
  { canon: "Английский", stems: ["англ", "english", "إنجل", "انجل"] },
  { canon: "Арабский", stems: ["араб", "arab", "عرب"] },
  { canon: "Французский", stems: ["франц", "french", "فرنس"] },
  { canon: "Итальянский", stems: ["итал", "italian", "إيطال", "ايطال"] },
  { canon: "Испанский", stems: ["испан", "spanish", "إسبان", "اسبان"] },
  { canon: "Немецкий", stems: ["немец", "german", "deutsch", "ألمان"] },
  { canon: "Русский", stems: ["русск", "russian", "روس"] },
];
const TRAVEL_WORDS = ["выезд", "поезд", "travel", "trip", "سفر"];
const TALL_WORDS = ["высок", "tall", "طويل"];
/** A companion counts as "tall" from this height. */
export const TALL_CM = 175;
const AGE_UNDER = /^(до|under|max|ماكس)$/;
const AGE_OVER = /^(от|за|from|over|старше|min)$/;
const AGE_SUFFIX = /^(лет|год|года|years?|سنة)$/;

const TOPIC_WORDS: Record<Topic, string[]> = {
  recommend: ["реком", "пригла", "друг", "recom", "invit", "friend", "أوص", "دعو"],
  premium: ["закрыт", "прем", "premium", "vip", "вип", "private", "клуб", "club", "خاص"],
  gift: ["подар", "gift", "هدي"],
  status: ["статус", "бонус", "уровен", "status", "bonus", "level", "مستو"],
  evening: ["вечер", "ужин", "evening", "dinner", "أمسي"],
  check: ["провер", "подлин", "фейк", "check", "verif", "fake", "تحق"],
  join: ["размест", "агентств", "join", "agency", "place", "عارض", "وكال"],
  cities: ["город", "cities", "city", "مدن", "مدين"],
  services: ["услуг", "сервис", "сопровожд", "эскорт", "service", "escort", "خدم", "مرافق"],
  match: ["подбор", "подобр", "match", "подходящ", "select", "اختي", "مطابق"],
  faq: ["вопрос", "как это", "faq", "how", "работает", "اسئل", "كيف"],
  guarantee: [
    "гарант",
    "безопас",
    "конфиден",
    "аноним",
    "guarantee",
    "safe",
    "privacy",
    "ضمان",
    "أمان",
    "سري",
  ],
};

const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").trim();

/** A city for one word, Russian case endings included («москве», «дубае»). */
export function cityOf(word: string): string | null {
  const w = norm(word);
  if (w.length < 3) return null;
  for (const c of CITIES) {
    for (const raw of [c.slug, c.ru, c.en, c.ar]) {
      const n = norm(raw);
      if (!n) continue;
      if (n.startsWith(w)) return c.slug;
      const stem = n.slice(0, Math.max(4, n.length - 2));
      if (n.length >= 4 && w.startsWith(stem)) return c.slug;
    }
  }
  return null;
}

export function parseQuery(query: string): InlineIntent {
  const intent: InlineIntent = {
    city: null,
    free: false,
    top: false,
    fresh: false,
    topic: null,
    langs: [],
    travel: false,
    ageMin: null,
    ageMax: null,
    tall: false,
    name: "",
  };
  const words = norm(query)
    .split(/[\s,.;!?]+/)
    .filter(Boolean);
  const inAge = (n: number) => n >= 18 && n <= 70;
  const rest: string[] = [];
  for (let k = 0; k < words.length; k++) {
    const word = words[k];
    const prev = words[k - 1] ?? "";
    const next = words[k + 1] ?? "";
    // Age: "25-30", "до 30", "от 25", "за 30", "28 лет".
    const range = /^(\d{2})[-–—](\d{2})$/.exec(word);
    if (range && inAge(+range[1]) && inAge(+range[2])) {
      intent.ageMin = Math.min(+range[1], +range[2]);
      intent.ageMax = Math.max(+range[1], +range[2]);
      continue;
    }
    const num = /^(\d{2,3})(лет|год|года|yo|years?|سنة)?$/.exec(word);
    if (num) {
      const n = +num[1];
      if (inAge(n)) {
        if (AGE_UNDER.test(prev)) intent.ageMax = n;
        else if (AGE_OVER.test(prev)) intent.ageMin = n;
        else if (num[2] || AGE_SUFFIX.test(next)) {
          intent.ageMin = Math.max(18, n - 2);
          intent.ageMax = n + 2;
          if (!num[2]) k++;
        }
      }
      continue;
    }
    if (AGE_UNDER.test(word) || AGE_OVER.test(word)) continue; // the preposition itself
    const flag = (Object.keys(FLAG_WORDS) as (keyof typeof FLAG_WORDS)[]).find((k2) =>
      FLAG_WORDS[k2].some((p) => word.startsWith(p)),
    );
    if (flag) {
      intent[flag] = true;
      continue;
    }
    const topic = (Object.keys(TOPIC_WORDS) as Topic[]).find((k2) =>
      TOPIC_WORDS[k2].some((p) => word.startsWith(p)),
    );
    if (topic) {
      intent.topic ??= topic;
      continue;
    }
    const lang = LANG_WORDS.find((l) => l.stems.some((s) => word.startsWith(s)));
    if (lang) {
      if (!intent.langs.includes(lang.canon)) intent.langs.push(lang.canon);
      continue;
    }
    if (TRAVEL_WORDS.some((s) => word.startsWith(s))) {
      intent.travel = true;
      continue;
    }
    if (TALL_WORDS.some((s) => word.startsWith(s))) {
      intent.tall = true;
      continue;
    }
    const city = cityOf(word);
    if (city && !intent.city) {
      intent.city = city;
      continue;
    }
    // «анкеты», «девушки», «модели»: words that only mean "show profiles".
    if (/^(анкет|девуш|модел|profil|girl|model|ملف|فتي)/.test(word)) continue;
    rest.push(word);
  }
  intent.name = rest.join(" ");
  return intent;
}

const isEmpty = (i: InlineIntent) =>
  !i.city &&
  !i.free &&
  !i.top &&
  !i.fresh &&
  !i.topic &&
  !i.name &&
  !i.langs.length &&
  !i.travel &&
  !i.ageMin &&
  !i.ageMax &&
  !i.tall;
const wantsProfiles = (i: InlineIntent) =>
  !!(
    i.city ||
    i.free ||
    i.top ||
    i.fresh ||
    i.name ||
    i.langs.length ||
    i.travel ||
    i.ageMin ||
    i.ageMax ||
    i.tall
  );

/** Everything a free-text word can match: name, interests, details, intro, languages. */
function haystack(p: BrowseCard["profile"]): string {
  return norm(
    [
      p.name,
      p.short_intro,
      p.bio,
      (p.interests ?? []).join(" "),
      (p.languages ?? []).join(" "),
      (p.details ?? []).map((d) => `${d.label} ${d.value}`).join(" "),
    ].join(" "),
  );
}

/** Profiles matching the query, the best first: available, then the top, then the newest. */
export function pickProfiles(deck: BrowseCard[], i: InlineIntent): BrowseCard[] {
  const now = Date.now();
  const rank = (c: BrowseCard) =>
    (c.profile.availability === "available" ? 4 : c.profile.availability === "limited" ? 2 : 0) +
    (isTopNow(c.profile, now) ? 3 : 0) +
    (c.profile.featured ? 1 : 0);
  const terms = norm(i.name).split(/\s+/).filter(Boolean);
  const list = deck.filter((c) => {
    const p = c.profile;
    if (i.city && !citiesOf(p).includes(i.city)) return false;
    if (i.free && p.availability !== "available") return false;
    if (i.top && !(isTopNow(p, now) || p.featured)) return false;
    if (i.travel && !p.travel_available) return false;
    if (i.tall && !(p.height_cm && p.height_cm >= TALL_CM)) return false;
    if (i.ageMin && p.age < i.ageMin) return false;
    if (i.ageMax && p.age > i.ageMax) return false;
    if (i.langs.length && !i.langs.every((l) => (p.languages ?? []).includes(l))) return false;
    if (terms.length) {
      const hay = haystack(p);
      if (!terms.every((term) => hay.includes(term))) return false;
    }
    return true;
  });
  const newest = (a: BrowseCard, b: BrowseCard) =>
    Date.parse(b.profile.created_at) - Date.parse(a.profile.created_at);
  return [...list].sort(i.fresh ? newest : (a, b) => rank(b) - rank(a) || newest(a, b));
}

// ---------- the cards ----------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ver = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 8);
const deep = (bot: string, param: string) => `https://t.me/${bot}?start=${param}`;
// Opens the Mini App inside Telegram (?startapp=…), not a browser. An inline
// message may not carry a web_app button, so a Mini App screen is reached this
// way; the app reads start_param and routes to the screen (see __root.tsx).
const startApp = (bot: string, param: string) => `https://t.me/${bot}?startapp=${param}`;
// The catalogue button opens the Mini App catalogue directly (not the bot's
// home screen, which was the dead end) while still carrying the sharer's
// referral in the start_param — the app credits it on open (see meTrack in
// src/lib/me.server.ts), just as the bot's /start once did.
const appCat = (bot: string, ref: string) => startApp(bot, `profiles_${ref}`);

/** A JPEG Telegram can fetch for a profile's inline card, or null (no usable cover). */
export function sharePhoto(c: BrowseCard, app: string): { photo: string; thumb: string } | null {
  // An https JPEG cover Telegram can take as-is: fastest, no server render.
  if (/^https:\/\//i.test(c.cover) && /\.jpe?g(\?|$)/i.test(c.cover)) {
    return { photo: c.cover, thumb: c.cover };
  }
  // Everything else — a stored WebP, or an https PNG/WebP — is re-encoded to a
  // JPEG by the /share/p route (the server fetches external URLs too).
  if (!app) return null;
  const v = ver(c.cover);
  const base = `${app}/share/p/${c.profile.id}.jpg`;
  return { photo: `${base}?v=${v}`, thumb: `${base}?s=t&v=${v}` };
}

export function profileCaption(c: BrowseCard, lang: Lang): string {
  const t = IT[lang];
  const p = c.profile;
  const where = citiesOf(p)
    .map((s) => cityName(s, lang))
    .join(", ");
  const price = priceGuideOf(p.price_from, p.price_currency, p.price_unit);
  const about = lang === "ru" ? p.short_intro.trim() : "";
  const avail = t.avail[p.availability as Availability] ?? "";
  return [
    `<b>${esc(p.name)}</b>, ${p.age} · ${esc(where)}${isTopNow(p) ? ` · ${t.top}` : ""}`,
    ...(about ? [`<i>${esc(about.length > 240 ? `${about.slice(0, 237)}…` : about)}</i>`] : []),
    "",
    [avail, price ? priceGuideLabel(price, lang) : ""].filter(Boolean).join(" · "),
    ...(c.proofs ? [t.proofs(c.proofs)] : []),
    "",
    `${t.profileCta}\n<i>18+</i>`,
  ]
    .filter((line, n, all) => line || (n > 0 && all[n - 1]))
    .join("\n");
}

type Ctx = {
  bot: string;
  app: string;
  ref: string;
  lang: Lang;
  /** Club prices for the showcase post's placeholders. */
  prices?: PostPrices;
};

function profileResult(c: BrowseCard, x: Ctx): InlineQueryResult | null {
  const pic = sharePhoto(c, x.app);
  if (!pic) return null;
  const t = IT[x.lang];
  const p = c.profile;
  const city = citiesOf(p)[0];
  const where = citiesOf(p)
    .map((s) => cityName(s, x.lang))
    .join(", ");
  const price = priceGuideOf(p.price_from, p.price_currency, p.price_unit);
  // The dropdown row: who, where, free-or-not, price — enough to choose without
  // sending. On send, the photo rides a large preview above the full card.
  const line = [
    where,
    t.avail[p.availability as Availability] ?? "",
    price ? priceGuideLabel(price, x.lang) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    type: "article",
    id: `p:${p.id}`,
    title: `${p.name}, ${p.age}${isTopNow(p) ? ` · ${t.top}` : ""}`,
    description: line,
    thumbnail_url: pic.thumb,
    input_message_content: {
      message_text: profileCaption(c, x.lang),
      parse_mode: "HTML",
      link_preview_options: { url: pic.photo, prefer_large_media: true, show_above_text: true },
    },
    reply_markup: new InlineKeyboard()
      .url(t.profileBtn, deep(x.bot, `rp_${x.ref}_${p.id}`))
      .row()
      .url(
        city ? t.moreIn(cityName(city, x.lang)) : t.moreAll,
        deep(x.bot, `rb_${x.ref}_${city ?? "all"}`),
      ),
  };
}

/** Bump when the pictures in public/promo are re-rendered, so Telegram refetches. */
const PROMO_IMG_V = 5;

type Img = { photo: string; thumb: string; w?: number; h?: number } | null;

/** System cards that have a bespoke branded picture (see src/server/topic-card.ts). */
const CARD_TOPICS = new Set<Topic>([
  "cities",
  "premium",
  "gift",
  "status",
  "evening",
  "check",
  "join",
  "services",
  "match",
  "faq",
  "guarantee",
]);

/** The picture for a system card: on-brand, meaning-specific, no model photo. */
function topicImg(app: string, topic: Topic): Img {
  if (!app || !CARD_TOPICS.has(topic)) return null;
  // A photograph with the card's title (public/promo/card, rendered by
  // scripts/render-promo-images.mjs); the version makes Telegram refetch.
  const url = `${app}/promo/card/${topic}.jpg?v=${PROMO_IMG_V}`;
  return { photo: url, thumb: url };
}

/**
 * Real profile photos for the invite cards, deduplicated, in catalogue order.
 * Each recommendation card takes the next one, so they show different faces
 * instead of the same brand logo repeated.
 */
function menuShots(deck: BrowseCard[], app: string): Img[] {
  const seen = new Set<string>();
  const out: Img[] = [];
  for (const c of deck) {
    const pic = sharePhoto(c, app);
    if (pic && !seen.has(pic.photo)) {
      seen.add(pic.photo);
      out.push({ photo: pic.photo, thumb: pic.thumb, w: 960, h: 1200 });
    }
  }
  return out;
}

// Visible quick-filter cards at the top of the list: the guest sees ready
// slices (available today, new, top, travel) instead of only typing. Each is a
// shareable collection led by a real photo, and the "show more" button lets the
// receiver keep filtering inline in their own chat (switch_inline_query_current_chat).
const QF = {
  ru: {
    free: "🟢 Свободны сегодня",
    top: "⭐ Топ недели",
    fresh: "🆕 Новенькие",
    travel: "✈️ Готовы к поездке",
    desc: "Подборка — нажмите, чтобы отправить другу",
    browse: "🔎 Показать",
    cap: (l: string, n: number) =>
      `<b>${l}</b>\n\n${n} анкет с фото — листайте прямо в Telegram, конфиденциально.\n<i>18+</i>`,
  },
  en: {
    free: "🟢 Available today",
    top: "⭐ Top of the week",
    fresh: "🆕 New faces",
    travel: "✈️ Ready to travel",
    desc: "A set — tap to send it to a friend",
    browse: "🔎 Show",
    cap: (l: string, n: number) =>
      `<b>${l}</b>\n\n${n} profiles with photos — leaf through them inside Telegram, discreetly.\n<i>18+</i>`,
  },
  ar: {
    free: "🟢 متاحات اليوم",
    top: "⭐ الأفضل هذا الأسبوع",
    fresh: "🆕 وجوه جديدة",
    travel: "✈️ جاهزات للسفر",
    desc: "مجموعة — اضغط لإرسالها إلى صديق",
    browse: "🔎 عرض",
    cap: (l: string, n: number) =>
      `<b>${l}</b>\n\n${n} ملفات بصور — تصفّحها داخل تيليجرام بسرية.\n<i>18+</i>`,
  },
} satisfies Record<Lang, Record<string, unknown>>;

/** Quick-filter collection cards for the empty query. */
function filterCards(x: Ctx, deck: BrowseCard[], shot: () => Img): InlineQueryResult[] {
  const q = QF[x.lang];
  const now = Date.now();
  const defs: { id: string; label: string; word: string; list: BrowseCard[] }[] = [
    {
      id: "free",
      label: q.free,
      word: "свободна",
      list: deck.filter((c) => c.profile.availability === "available"),
    },
    {
      id: "fresh",
      label: q.fresh,
      word: "новые",
      list: deck.filter((c) => Date.parse(c.profile.created_at) >= now - 30 * 86_400_000),
    },
    {
      id: "top",
      label: q.top,
      word: "топ",
      list: deck.filter((c) => isTopNow(c.profile, now) || c.profile.featured),
    },
    {
      id: "travel",
      label: q.travel,
      word: "выезд",
      list: deck.filter((c) => c.profile.travel_available),
    },
  ];
  return defs
    .filter((d) => d.list.length >= 2)
    .map((d) => {
      const lead = d.list
        .map((c) => sharePhoto(c, x.app))
        .find((p): p is NonNullable<typeof p> => !!p);
      const img: Img = lead ? { photo: lead.photo, thumb: lead.thumb, w: 960, h: 1200 } : shot();
      return card(
        `qf:${d.id}`,
        `${d.label} · ${d.list.length}`,
        q.desc,
        q.cap(d.label, d.list.length),
        new InlineKeyboard()
          .switchInlineCurrent(q.browse, d.word)
          .row()
          .url(IT[x.lang].catalogue, appCat(x.bot, x.ref)),
        img,
      );
    });
}

/**
 * Ready-made selling posts, sendable into any chat. Each goes out as a real
 * photo message (not a link preview in a quoted box): a magazine-style picture
 * — a public-domain photograph (city at night, champagne, a lounge) with a
 * short serif headline and a small «TRUMP CURVES · 18+» line, no big logo or
 * symbol — and the selling copy as its caption. The pictures are static files
 * rendered by scripts/render-promo-images.mjs (public/promo/<key>.jpg), so they
 * load instantly and never depend on an image-generation key. No model's
 * catalogue photo is used. Russian only (captions are Russian) and only when
 * there is a host to serve the image from.
 */
const POSTER_DESC: Record<Lang, string> = {
  ru: "Готовый пост с картинкой — отправьте в любой чат",
  en: "A ready post with a picture — send to any chat",
  ar: "منشور جاهز بصورة — أرسله إلى أي محادثة",
};

export function posterResults(x: Ctx): InlineQueryResult[] {
  if (!x.app) return [];
  // Russian uses CHANNEL_POSTS as is; English and Arabic get localised copy and
  // their own rendered images (public/promo/<lang>/). Other languages: no posts.
  const loc = x.lang === "ru" ? null : postCopy;
  if (x.lang !== "ru" && x.lang !== "en" && x.lang !== "ar") return [];
  const langDir = x.lang === "ru" ? "" : `${x.lang}/`;
  return CHANNEL_POSTS.map((post) => {
    const copy = loc ? loc(post.key, x.lang) : null;
    const label = copy?.label ?? post.label;
    const caption = fillPostPrices(copy?.caption ?? post.caption, x.prices);
    const kb = new InlineKeyboard();
    post.buttons.forEach((row, ri) => {
      if (ri > 0) kb.row();
      row.forEach((b, ci) => {
        // Every button opens its target directly inside Telegram: an app
        // section via ?startapp= (the catalogue carries the sharer's referral,
        // credited on open), a bot flow (evening, gift) via ?start=. Earlier
        // «Смотреть анкеты» used ?start=ref_<code>, which dropped the guest onto
        // the bot's home screen instead of the catalogue — a dead end.
        // App buttons also carry this post's key (a stripped-off marker) so an
        // open can be attributed to the post that drove it (post-reach stats).
        const href =
          "app" in b
            ? b.app === "profiles"
              ? startApp(x.bot, withPostMarker(`profiles_${x.ref}`, post.key))
              : startApp(x.bot, withPostMarker(b.app, post.key))
            : deep(x.bot, b.start);
        kb.url(copy?.buttons[ri]?.[ci] ?? b.text, href);
      });
    });
    return {
      type: "photo",
      id: `poster:${post.key}`,
      photo_url: `${x.app}/promo/${langDir}${post.key}.jpg?v=${PROMO_IMG_V}`,
      thumbnail_url: `${x.app}/promo/${langDir}${post.key}-t.jpg?v=${PROMO_IMG_V}`,
      photo_width: 1080,
      photo_height: 1350,
      title: `📣 ${label}`,
      description: POSTER_DESC[x.lang],
      caption,
      parse_mode: "HTML",
      reply_markup: kb,
    };
  });
}

function recResults(x: Ctx, shot: () => Img): InlineQueryResult[] {
  const t = IT[x.lang];
  return t.rec.map((r, n) =>
    card(
      `rec:${n + 1}`,
      r.title,
      r.desc,
      r.card,
      new InlineKeyboard()
        .url(t.catalogue, appCat(x.bot, x.ref))
        .row()
        .url(t.browse, deep(x.bot, `rb_${x.ref}_all`))
        .url(t.premiumBtn, deep(x.bot, "premium")),
      shot(),
    ),
  );
}

/**
 * A menu card. With an image it goes out as a photo message (every card the
 * guest sends then carries a picture, as asked); without one — no WEBAPP_URL,
 * so no picture host — it falls back to a text article with a small thumb.
 */
function card(
  id: string,
  title: string,
  description: string,
  caption: string,
  kb: InlineKeyboard,
  img: Img,
  fallbackThumb = "",
): InlineQueryResult {
  // Always an article, so the inline dropdown is a readable list (thumbnail +
  // title + description) instead of a wall of faces with no captions. A card
  // with a photo still goes out looking like a photo: the image rides a large
  // link preview above the text.
  const thumbnail = img?.thumb || img?.photo || fallbackThumb;
  return {
    type: "article",
    id,
    title,
    description,
    input_message_content: {
      message_text: caption,
      parse_mode: "HTML",
      link_preview_options: img
        ? { url: img.photo, prefer_large_media: true, show_above_text: true }
        : { is_disabled: true },
    },
    reply_markup: kb,
    ...(thumbnail ? { thumbnail_url: thumbnail } : {}),
  };
}

function citiesResult(
  x: Ctx,
  deck: BrowseCard[],
  brand: Img,
  thumb: string,
): InlineQueryResult | null {
  const counts = cityCounts(deck).slice(0, 8);
  if (!counts.length) return null;
  const t = IT[x.lang];
  const kb = new InlineKeyboard();
  counts.forEach((c, n) => {
    kb.url(`${cityName(c.slug, x.lang)} · ${c.count}`, deep(x.bot, `rb_${x.ref}_${c.slug}`));
    if (n % 2 === 1) kb.row();
  });
  if (counts.length % 2 === 1) kb.row();
  kb.url(t.allCities(deck.length), deep(x.bot, `rb_${x.ref}_all`));
  return card("cities", t.citiesTitle, t.citiesDesc, t.citiesCard, kb, brand, thumb);
}

function cityAllResult(
  x: Ctx,
  city: string,
  n: number,
  img: Img,
  thumb: string,
): InlineQueryResult {
  const t = IT[x.lang];
  const name = cityName(city, x.lang);
  return card(
    `city:${city}`,
    t.cityAllTitle(name, n),
    t.cityAllDesc,
    t.cityAllCard(esc(name), n),
    new InlineKeyboard().url(t.moreIn(name), deep(x.bot, `rb_${x.ref}_${city}`)),
    img,
    thumb,
  );
}

async function topicResults(
  topic: Topic,
  x: Ctx,
  userId: number,
  thumb: string,
  deck: BrowseCard[],
  shot: () => Img,
): Promise<InlineQueryResult[]> {
  const t = IT[x.lang];
  const img = topicImg(x.app, topic);
  switch (topic) {
    case "recommend":
      return recResults(x, shot);
    case "cities": {
      const r = citiesResult(x, deck, img, thumb);
      return r ? [r] : [];
    }
    case "premium":
      return [
        card(
          "premium",
          t.premiumTitle,
          t.premiumDesc,
          t.premiumCard,
          new InlineKeyboard().url(t.premiumOpen, deep(x.bot, "premium")),
          img,
          thumb,
        ),
      ];
    case "gift": {
      const open = (await listOpenGifts(userId).catch(() => [])).filter((g) => g.kind === "gift");
      const mine = open.map((g) =>
        card(
          `gift:${g.code}`,
          t.giftTitle,
          t.giftDesc(new Date(g.link_expires_at).toLocaleDateString("ru-RU")),
          t.giftCard,
          new InlineKeyboard().url(t.giftOpen, giftLink(x.bot, g.code)),
          img,
          thumb,
        ),
      );
      return [
        ...mine,
        card(
          "gift:buy",
          t.giftBuyTitle,
          t.giftBuyDesc,
          t.giftBuyCard,
          new InlineKeyboard().url(t.giftBuyBtn, deep(x.bot, "gift")),
          img,
          thumb,
        ),
      ];
    }
    case "status": {
      const st = await loyaltyState(userId, x.lang).catch(() => null);
      if (!st || st.score <= 0) return [];
      return [
        card(
          "status",
          t.statusTitle(st.levelName),
          t.statusDesc,
          t.statusCard(esc(st.levelName)),
          new InlineKeyboard().url(t.statusBtn, appCat(x.bot, x.ref)),
          img,
          thumb,
        ),
      ];
    }
    case "evening":
      return [
        card(
          "evening",
          t.eveningTitle,
          t.eveningDesc,
          t.eveningCard,
          new InlineKeyboard().url(t.eveningBtn, deep(x.bot, "evening")),
          img,
          thumb,
        ),
      ];
    case "check":
      return x.app
        ? [
            card(
              "check",
              t.checkTitle,
              t.checkDesc,
              t.checkCard,
              new InlineKeyboard().url(t.checkBtn, startApp(x.bot, "verify")),
              img,
              thumb,
            ),
          ]
        : [];
    case "join":
      return [
        card(
          "join",
          t.joinTitle,
          t.joinDesc,
          t.joinCard,
          new InlineKeyboard().url(t.joinBtn, deep(x.bot, "join")),
          img,
          thumb,
        ),
      ];
    case "services":
      return x.app
        ? [
            card(
              "services",
              t.servicesTitle,
              t.servicesDesc,
              t.servicesCard,
              new InlineKeyboard().url(t.servicesBtn, startApp(x.bot, "services")),
              img,
              thumb,
            ),
          ]
        : [];
    case "match":
      return x.app
        ? [
            card(
              "match",
              t.matchTitle,
              t.matchDesc,
              t.matchCard,
              new InlineKeyboard().url(t.matchBtn, startApp(x.bot, "match")),
              img,
              thumb,
            ),
          ]
        : [];
    case "faq":
      return x.app
        ? [
            card(
              "faq",
              t.faqTitle,
              t.faqDesc,
              t.faqCard,
              new InlineKeyboard().url(t.faqBtn, startApp(x.bot, "faq")),
              img,
              thumb,
            ),
          ]
        : [];
    case "guarantee":
      return x.app
        ? [
            card(
              "guarantee",
              t.guaranteeTitle,
              t.guaranteeDesc,
              t.guaranteeCard,
              new InlineKeyboard().url(t.guaranteeBtn, startApp(x.bot, "legal")),
              img,
              thumb,
            ),
          ]
        : [];
  }
}

/** Every inline result for one query: the menu, a topic, or profiles (paged by offset). */
/** Which category the guest asked for by the word they typed (Russian menu). */
export function categoryOf(query: string): "profiles" | "posts" | "menu" | null {
  const q = query.toLowerCase().replace(/ё/g, "е").trim();
  if (!q) return null;
  if (/^(пост|post|канал|реклам)/.test(q)) return "posts";
  if (/^(раздел|меню|menu|section|сервис|услуг)/.test(q)) return "menu";
  if (/^(анкет|девуш|модел|profil|girl|model)/.test(q)) return "profiles";
  return null;
}

/**
 * Inline mode sends whatever result is tapped, so a category can't be a result:
 * tapping it would post «✨ Разделы» into the chat before anything was chosen.
 * The category is picked first through the button above the results instead:
 * it opens the bot (?start=cats), where three buttons bring the guest back to
 * the same chat with the inline field already filtered — nothing is sent until
 * they tap a ready post there.
 */
export const CATEGORY_START = "cats";
export const CATEGORY_PICK = "📂 Выбрать категорию: анкеты · посты · разделы";
export const CATEGORY_OTHER = "📂 Другая категория";
/** The inline button that opens the visual catalogue of posts (Mini App /send). */
export const CATALOGUE_OPEN = "🗂 Открыть каталог: анкеты · посты · разделы";
export const CATALOGUE_OTHER = "🗂 Каталог — выбрать другое";
export const CATEGORIES = [
  { title: "💃 Анкеты", word: "анкеты" },
  { title: "📣 Посты для чатов", word: "посты" },
  { title: "✨ Разделы", word: "разделы" },
] as const;

/** The bot's reply to ?start=cats: the categories, each re-opening the inline field. */
export function categoryPicker(app = ""): { text: string; reply_markup: InlineKeyboard } {
  const kb = new InlineKeyboard();
  // The visual catalogue first: categories and posts as pictures, like an app.
  if (app) kb.webApp(CATALOGUE_OPEN, `${app}/send`).row();
  CATEGORIES.forEach((c, i) => {
    if (i > 0) kb.row();
    kb.switchInline(c.title, c.word);
  });
  return {
    text:
      "<b>Что отправить в чат?</b>\n\n" +
      "Выберите категорию — вы вернётесь в тот же чат, и там откроется список готовых постов. " +
      "Ничего не уйдёт, пока вы сами не нажмёте на нужный пост.",
    reply_markup: kb,
  };
}

export async function buildInlineResults(opts: {
  query: string;
  offset: string;
  userId: number;
  lang: Lang;
  bot: string;
  app: string;
}): Promise<{
  results: InlineQueryResult[];
  nextOffset: string;
  /** Show the category button above the results instead of the private console. */
  pick?: "first" | "other";
}> {
  const { userId, lang, bot, app } = opts;
  const member = await ensureMember(userId);
  const prices: PostPrices = dbAvailable()
    ? await getSettings()
        .then(postPricesFrom)
        .catch(() => ({}))
    : {};
  const x: Ctx = { bot, app, ref: member.ref_code, lang, prices };
  const deck = app ? await loadDeck().catch(() => [] as BrowseCard[]) : [];
  const thumb = app ? `${app}/og.jpg` : "";
  // Only profiles and the invite carry a big photo (a real girl, matching the
  // text). Service cards — the city picker, premium, FAQ, "for models", … — go
  // out as clean text, never a model's photo over an unrelated caption.
  const shots = menuShots(deck, app);
  const brandImg: Img = app ? { photo: `${app}/og.jpg`, thumb: `${app}/og.jpg` } : null;
  let shotIdx = 0;
  const nextShot = (): Img => (shots.length ? shots[shotIdx++ % shots.length]! : brandImg);
  const intent = parseQuery(opts.query);
  const start = Math.max(0, Number(opts.offset) || 0);
  const results: InlineQueryResult[] = [];
  const profiles = (list: BrowseCard[]) =>
    list.map((c) => profileResult(c, x)).filter((r): r is InlineQueryResult => !!r);

  const menuTopics: Topic[] = [
    "cities",
    "premium",
    "match",
    "services",
    "gift",
    "status",
    "evening",
    "faq",
    "guarantee",
    "check",
    "join",
  ];

  // «#<id>» — one exact post chosen in the visual catalogue (Mini App /send):
  // the list shows just it, so the last tap sends what was picked.
  const picked = pickedId(opts.query);
  if (picked) {
    let pool: InlineQueryResult[];
    if (picked.startsWith("poster:")) pool = posterResults(x);
    else if (picked.startsWith("p:"))
      pool = profiles(deck.filter((c) => `p:${c.profile.id}` === picked));
    else if (picked.startsWith("qf:")) pool = filterCards(x, deck, nextShot);
    else if (picked.startsWith("city:")) {
      // One city's collection, wearing that city's best cover.
      const slug = picked.slice(5);
      const found = pickProfiles(deck, parseQuery(slug)).filter((c) => !!slug);
      const cover = found
        .map((c) => sharePhoto(c, app))
        .find((p): p is NonNullable<typeof p> => !!p);
      const img: Img = cover
        ? { photo: cover.photo, thumb: cover.thumb, w: 960, h: 1200 }
        : nextShot();
      pool =
        found.length && cityOf(slug) === slug
          ? [cityAllResult(x, slug, found.length, img, thumb)]
          : [];
    } else {
      pool = [];
      for (const topic of menuTopics)
        pool.push(...(await topicResults(topic, x, userId, thumb, deck, nextShot)));
    }
    return {
      results: pool.filter((r) => r.id === picked).slice(0, 1),
      nextOffset: "",
      pick: "other",
    };
  }

  // Categories (Russian): the guest picks one from the top of the menu, or types
  // its word. «Посты» are the ready-made pictures to send into any chat; «Разделы»
  // are the service/menu cards; «Анкеты» are the profiles (handled by parseQuery).
  const cat = x.lang === "ru" ? categoryOf(opts.query) : null;
  if (cat === "posts") {
    return { results: posterResults(x).slice(start, start + 50), nextOffset: "", pick: "other" };
  }
  if (cat === "menu") {
    // «Анкеты по городам» belongs with the profiles, so «Разделы» never opens
    // on a profiles card.
    for (const topic of menuTopics.filter((t) => t !== "cities"))
      results.push(...(await topicResults(topic, x, userId, thumb, deck, nextShot)));
    return { results: results.slice(0, 50), nextOffset: "", pick: "other" };
  }
  if (cat === "profiles") {
    // Just the profiles (with a way back to the categories), paged on scroll.
    const all = profiles(pickProfiles(deck, intent));
    if (start > 0) {
      const page = all.slice(start, start + PAGE);
      return {
        results: page,
        nextOffset: start + PAGE < all.length ? String(start + PAGE) : "",
        pick: "other",
      };
    }
    // Only real profiles. Collection cards («🟢 Свободны сегодня · N», «Анкеты
    // по городам») looked like filters here but were sendable: a tap posted
    // the collection before any profile was chosen. They stay in the visual
    // catalogue (/send), where each one is shown as the post it is.
    return {
      results: all.slice(0, HOME_PROFILES),
      nextOffset: all.length > HOME_PROFILES ? String(HOME_PROFILES) : "",
      pick: "other",
    };
  }

  // Russian menu with nothing typed: the category comes first (button above),
  // so no list of sendable cards shows until a category is chosen.
  if (isEmpty(intent) && x.lang === "ru") return { results: [], nextOffset: "", pick: "first" };

  if (isEmpty(intent)) {
    const all = profiles(pickProfiles(deck, intent));
    // Pages after the first are just more profiles, so the whole catalogue is
    // reachable by scrolling — not only the first six.
    if (start > 0) {
      const page = all.slice(start, start + PAGE);
      return { results: page, nextOffset: start + PAGE < all.length ? String(start + PAGE) : "" };
    }
    // First screen: category chooser → top profiles → ready-made posts → the
    // menu sections, so the list reads by category instead of a long jumble.
    shotIdx = Math.min(HOME_PROFILES, shots.length);
    // Visible filters first, so the guest can pick a slice without typing.
    results.push(...filterCards(x, deck, nextShot));
    results.push(...all.slice(0, HOME_PROFILES));
    // Ready-made selling posts on real model photos, sendable into any chat.
    results.push(...posterResults(x));
    for (const topic of menuTopics) {
      results.push(...(await topicResults(topic, x, userId, thumb, deck, nextShot)));
    }
    return {
      results: results.slice(0, 50),
      nextOffset: all.length > HOME_PROFILES ? String(HOME_PROFILES) : "",
    };
  }

  if (intent.topic && start === 0) {
    results.push(...(await topicResults(intent.topic, x, userId, thumb, deck, nextShot)));
  }
  if (wantsProfiles(intent) || !intent.topic) {
    const found = pickProfiles(deck, intent);
    const cards = profiles(found);
    if (start === 0 && intent.city && found.length > 1) {
      // The city card wears that city's best cover, or a real profile photo.
      const cover = found
        .map((c) => sharePhoto(c, app))
        .find((p): p is NonNullable<typeof p> => !!p);
      const cityImg: Img = cover
        ? { photo: cover.photo, thumb: cover.thumb, w: 960, h: 1200 }
        : nextShot();
      results.unshift(cityAllResult(x, intent.city, found.length, cityImg, thumb));
    }
    results.push(...cards.slice(start, start + PAGE));
    if (start === 0 && !cards.length && !results.length) {
      results.push(
        card(
          "nothing",
          IT[lang].nothingTitle,
          IT[lang].nothingDesc,
          IT[lang].rec[0].card,
          new InlineKeyboard().url(IT[lang].catalogue, appCat(bot, x.ref)),
          nextShot(),
          thumb,
        ),
      );
      results.push(...posterResults(x));
    }
    const next = start + PAGE < cards.length ? String(start + PAGE) : "";
    return { results: results.slice(0, 50), nextOffset: next };
  }
  return { results: results.slice(0, 50), nextOffset: "" };
}

export function registerInline(
  bot: Bot,
  webAppUrl = "",
  isAdmin: (id?: number) => boolean = () => false,
): void {
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";

  // A guest actually sent one of the ready-made posts into a chat. Count it per
  // post so the owner sees which posts get used (needs inline feedback on in
  // BotFather — /setinlinefeedback; harmless when off). Result ids are
  // "poster:<key>".
  bot.on("chosen_inline_result", async (ctx) => {
    const id = ctx.chosenInlineResult?.result_id ?? "";
    const m = /^poster:([a-z]{2,20})$/.exec(id);
    if (!m) return;
    const { recordPostReach } = await import("@/server/post-reach");
    void recordPostReach(m[1], "share");
  });

  bot.on("inline_query", async (ctx) => {
    const from = ctx.inlineQuery.from;
    const lang = guestLocale(from.language_code);
    const raw = (ctx.inlineQuery.query ?? "").trim();
    // A saved-post code (like @PostBot): an admin typing their code gets that
    // exact post to send on. Personal — only the admin who saved it sees it.
    if (SAVED_CODE_RE.test(raw) && isAdmin(from.id)) {
      const saved = await getSavedPost(raw).catch(() => null);
      if (saved && saved.adminId === from.id) {
        const kb = new InlineKeyboard();
        saved.buttons.forEach((row, ri) => {
          if (ri > 0) kb.row();
          for (const b of row) kb.url(b.text, canonicalSharedAppUrl(b.url, ctx.me.username, app));
        });
        await ctx
          .answerInlineQuery(
            [
              {
                type: "photo",
                id: `saved:${saved.code}`,
                photo_file_id: saved.photoFileId,
                title: saved.label || "Сохранённый пост",
                description: `Код ${saved.code} — нажмите, чтобы отправить`,
                caption: saved.caption,
                parse_mode: "HTML",
                ...(saved.buttons.length ? { reply_markup: kb } : {}),
              },
            ],
            { cache_time: 0, is_personal: true },
          )
          .catch((e) => console.warn("[inline] saved answer failed:", (e as Error).message));
        return;
      }
    }
    let results: InlineQueryResult[] = [];
    let nextOffset = "";
    let pick: "first" | "other" | undefined;
    let status: Awaited<ReturnType<typeof latestRequestStatus>> = null;
    try {
      if (dbAvailable()) {
        status = await latestRequestStatus(from.id).catch(() => null);
        ({ results, nextOffset, pick } = await buildInlineResults({
          query: ctx.inlineQuery.query ?? "",
          offset: ctx.inlineQuery.offset ?? "",
          userId: from.id,
          lang,
          bot: ctx.me.username,
          app,
        }));
      }
    } catch (e) {
      console.error("[inline] query failed:", e);
      recordBotError(e);
    }
    await ctx
      .answerInlineQuery(results, {
        cache_time: 10,
        is_personal: true,
        next_offset: nextOffset,
        button: pick
          ? app
            ? {
                text: pick === "first" ? CATALOGUE_OPEN : CATALOGUE_OTHER,
                web_app: { url: `${app}/send?from=inline` },
              }
            : {
                text: pick === "first" ? CATEGORY_PICK : CATEGORY_OTHER,
                start_parameter: CATEGORY_START,
              }
          : app
            ? {
                text: consoleButtonText(lang, status, vanishTimerOf(from.id) > 0),
                web_app: { url: `${app}/me?from=inline` },
              }
            : { text: IT[lang].openBot, start_parameter: "gift" },
      })
      .catch((e) => console.warn("[inline] answer failed:", (e as Error).message));
  });

  // ?start=cats — the category picker behind the button above inline results.
  bot.command("start", async (ctx, next) => {
    if (String(ctx.match ?? "").trim() !== CATEGORY_START) return next();
    const p = categoryPicker(app);
    await ctx
      .reply(p.text, { parse_mode: "HTML", reply_markup: p.reply_markup })
      .catch((e) => console.warn("[inline] category picker failed:", (e as Error).message));
  });

  // Guest-pass cards sent before passes were removed: they open nothing now.
  bot.callbackQuery(OLD_PASS_RE, async (ctx) => {
    const t = IT[guestLocale(ctx.from.language_code)];
    await ctx.answerCallbackQuery({ text: t.oldPass, show_alert: true }).catch(() => undefined);
    const inlineId = ctx.callbackQuery.inline_message_id;
    if (inlineId) {
      await ctx.api
        .editMessageTextInline(inlineId, t.oldPass, {
          reply_markup: new InlineKeyboard().url(t.catalogue, `https://t.me/${ctx.me.username}`),
        })
        .catch(() => undefined);
    }
  });
}
