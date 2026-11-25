// Ready-made promo posts: the caption (Telegram HTML) and buttons a post goes
// out with — to the info channel, through inline mode, or by saved code. Pure
// data, shared by the bot and the Mini App catalogue preview.

export type PostButton = { text: string } & ({ app: string } | { start: string });

export type ChannelPost = {
  /** Matches a poster key in promo-card.ts. */
  key: string;
  /** Short label for the admin list. */
  label: string;
  /** Channel caption (Telegram HTML, ≤ 1024). */
  caption: string;
  /** The guest-facing call-to-action buttons. */
  buttons: PostButton[][];
};

/** Club access prices for a post's {price_all} / {price_city} placeholders. */
export type PostPrices = { all?: string; city?: string };

/** The rouble prices of access forever, from the settings table. */
export function postPricesFrom(settings: Record<string, string | undefined>): PostPrices {
  return {
    all: settings.club_price_rub_all_forever?.trim() || undefined,
    city: settings.club_price_rub_city_forever?.trim() || undefined,
  };
}

/** A caption with its price placeholders filled; an unknown price reads «по заявке». */
export function fillPostPrices(caption: string, prices: PostPrices = {}): string {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return caption
    .replace(/\{price_all\}/g, prices.all ? esc(prices.all) : "по заявке")
    .replace(/\{price_city\}/g, prices.city ? esc(prices.city) : "по заявке");
}

const SEE: PostButton = { text: "✦ Смотреть анкеты", app: "profiles" };
const CLUB: PostButton = { text: "💎 Закрытый каталог", app: "premium" };

export const CHANNEL_POSTS: ChannelPost[] = [
  {
    key: "girls",
    label: "🔥 Живые анкеты",
    caption:
      "<b>Листай. Выбирай. Пиши.</b>\n\n<i>Ты видишь её настоящей — до первого сообщения.</i>\n\n<blockquote><b>Живые анкеты</b>\nфото без фильтров, параметры и видео</blockquote>\n<blockquote><b>Кто свободен сегодня</b>\nдоступность обновляется каждый день</blockquote>\n<blockquote><b>Всё в Telegram</b>\nанонимно, без звонков и лишних приложений</blockquote>\n\nВыбор занимает минуту — <u>остальное берёт на себя консьерж</u>.\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "premium",
    label: "💎 Каталоги и тарифы",
    caption:
      "<b>Каталоги и тарифы</b>\n\n<i>Один платёж — доступ навсегда. Без подписок и продлений.</i>\n\n<blockquote><b>💎 VIP · все города</b>\nзакрытые анкеты во всех городах: ТОП-модели, медийные лица, новые лица первыми, личный консьерж\n<b>Доступ навсегда: {price_all}</b></blockquote>\n<blockquote><b>🏙 Каталог вашего города</b>\nвсе закрытые анкеты одного города и подбор под ваш вечер\n<b>Доступ навсегда: {price_city}</b></blockquote>\n\nПригласить можно на ужин, вечер, <u>ночь</u> или в поездку — стоимость встречи указана в анкете каждой модели.\n\nКаждая анкета проверена вручную. Оплата — только в боте, без посредников.\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[{ text: "💎 Открыть доступ", app: "premium" }], [SEE]],
  },
  {
    key: "evening",
    label: "🥂 Вечер под ключ",
    caption:
      "<b>Когда вечер — это не вопрос, а решение</b>\n\n<blockquote><i>Ты занят. У тебя нет времени на долгие переписки и лишние риски.</i></blockquote>\n\nОпиши вечер одной фразой — «завтра в девять, ужин и продолжение». <b>Консьерж</b> подберёт спутницу, ресторан и все детали.\n\nБез звонков, без имён — <u>всё внутри Telegram</u>.\n\n<b>Ты выбираешь — остальное на нас.</b>\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[{ text: "🌙 Описать вечер", start: "evening" }], [SEE]],
  },
  {
    key: "privacy",
    label: "🛡 Полная анонимность",
    caption:
      "<b>Никто не узнает</b>\n\n<i>Самый частый вопрос: «А это точно останется между нами?»</i>\n\n<blockquote><b>Ни звонков, ни имён</b>\nвсё общение — только внутри Telegram</blockquote>\n<blockquote><b>Исчезающий чат</b>\nпереписка не остаётся в телефоне</blockquote>\n<blockquote><b>Тихие уведомления</b>\nничего не всплывёт на экране в неудобный момент</blockquote>\n<blockquote><b>Защита от подделок</b>\nпроверка, что вы пишете именно нам</blockquote>\n\nКонфиденциальность — <u>не опция, а основа</u> нашей работы.\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[{ text: "🛡 Как отличить нас от подделок", app: "verify" }], [SEE]],
  },
  {
    key: "today",
    label: "✨ Свободны сегодня",
    caption:
      "<b>Планы на сегодня?</b>\n\n<i>Не нужно ждать выходных — вечер или ночь можно устроить уже сегодня.</i>\n\nВ каталоге видно, <b>кто свободен прямо сейчас</b>: настоящие фото, актуальная доступность, ответ консьержа за минуты.\n\nПара сообщений — и <u>вечер собран</u>.\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "elite",
    label: "✨ Элитный эскорт",
    caption:
      "<b>Спутница вашего уровня</b>\n\n<blockquote><i>Ужин с партнёрами, закрытое событие, деловая поездка — рядом должен быть человек, с которым не стыдно появиться где угодно.</i></blockquote>\n\n<blockquote><b>Стиль и манеры</b>\nумеет держаться в любом обществе</blockquote>\n<blockquote><b>Образованность</b>\nподдержит разговор на любую тему</blockquote>\n<blockquote><b>Конфиденциальность</b>\nни одного лишнего слова — никому</blockquote>\n\n<b>Выберите свою — консьерж организует встречу.</b>\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "travel",
    label: "✈️ Сопровождение в поездке",
    caption:
      "<b>Локация не имеет значения</b>\n\n<i>«А есть ли спутницы в Дубае, Москве, Стамбуле?»</i>\n\nTrump Curves работает <b>без привязки к географии</b>: анкеты с отметкой «выезд» готовы составить компанию в поездке.\n\nПерелёт, трансфер, отель — <u>логистику консьерж берёт на себя</u>.\n\n<b>Ты выбираешь — мы организуем.</b>\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[{ text: "✈️ Обсудить поездку", start: "evening" }], [SEE]],
  },
  {
    key: "verified",
    label: "✅ Проверенные анкеты",
    caption:
      "<b>На фото — она. И на встрече — она</b>\n\n<i>Главный страх — увидеть на встрече совсем другого человека.</i>\n\n<blockquote><b>Настоящие фото</b>\nбез фильтров и чужих снимков</blockquote>\n<blockquote><b>Подтверждение вживую</b>\nанкеты проверяем по видео</blockquote>\n<blockquote><b>Защита от фейков</b>\nпроверка аккаунтов и ссылок на нас</blockquote>\n\nМы отвечаем за каждую анкету — <u>поэтому проверяем всё сами</u>.\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[{ text: "🛡 Как мы проверяем", app: "verify" }], [SEE]],
  },
  {
    key: "concierge",
    label: "🛎 Личный консьерж",
    caption:
      "<b>Просто скажите, чего хочется</b>\n\n<i>Ресторан, трансфер, спутница, сюрприз — одной фразой.</i>\n\n<blockquote><b>Подбор под запрос</b>\nзадаёте параметры — получаете варианты</blockquote>\n<blockquote><b>Вечер под ключ</b>\nстолик, машина и все детали заранее</blockquote>\n<blockquote><b>Без лишних вопросов</b>\nделикатно, быстро и анонимно</blockquote>\n\n<b>Консьерж на связи круглосуточно.</b>\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[{ text: "🌙 Собрать вечер", start: "evening" }], [SEE]],
  },
  {
    key: "gift",
    label: "🎁 Подарить доступ",
    caption:
      "<b>Подарок, который точно запомнят</b>\n\n<i>Когда всё уже есть — дарят впечатления.</i>\n\nДоступ в <b>закрытый каталог</b> для друга. <u>Анонимно</u>: он не узнает, от кого.\n\nВыберите подарок — остальное сделает бот.\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[{ text: "🎁 Выбрать подарок", start: "gift" }], [SEE]],
  },
  {
    key: "vip",
    label: "🥂 VIP-вечер",
    caption:
      "<b>Вечер по высшему разряду</b>\n\n<blockquote><i>Когда нужен не просто вечер, а впечатление.</i></blockquote>\n\n<blockquote><b>Лучшие анкеты</b>\nиз закрытого каталога</blockquote>\n<blockquote><b>Личный консьерж</b>\nпервому запросу — особое внимание</blockquote>\n<blockquote><b>Всё продумано</b>\nот столика до трансфера</blockquote>\n\n<b>Тихо. Красиво. Только для своих.</b>\n\n<b>Trump Curves</b> · <i>только для своих</i> · 18+",
    buttons: [[{ text: "🥂 Заказать вечер", start: "evening" }], [CLUB]],
  },
];

// Localised copy for the ready-made posts sent through inline mode, so a guest
// sharing into an English- or Arabic-speaking chat gets the post in that
// language. The button targets (app/start) come from CHANNEL_POSTS above;
// `buttons` here only carries the localised label for each one, in the same
// shape. Keys match CHANNEL_POSTS; the images are rendered per language into
// public/promo/<lang>/ by scripts/render-promo-images.mjs.
export type PostCopy = { label: string; caption: string; buttons: string[][] };

const EN: Record<string, PostCopy> = {
  girls: {
    label: "🔥 Live profiles",
    caption:
      "🔥 <b>Swipe. Choose. Message.</b>\n\n" +
      "Profiles with real photos — no filters, no surprises.\n\n✓ see who is free today\n✓ fully private, inside Telegram\n✓ a concierge always on hand\n\nTap and browse 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["✦ View profiles"], ["💎 Private catalogue"]],
  },
  premium: {
    label: "💎 Private catalogue",
    caption:
      "💎 <b>Not everyone gets in</b>\n\n" +
      "The private catalogue: top models and public faces you won't find in the open list.\n\n✓ members only\n✓ strict confidentiality\n\nSee how to get in 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["💎 How to get in"], ["✦ View profiles"]],
  },
  evening: {
    label: "🥂 An evening, handled",
    caption:
      "🥂 <b>Describe the evening in one line</b>\n\n" +
      "«Tomorrow at nine, dinner and more» is enough. The concierge arranges the companion, the table and the details.\n\n✓ no long chats\n✓ no awkward questions\n\nTry it 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🌙 Describe the evening"], ["✦ View profiles"]],
  },
  privacy: {
    label: "🛡 Full discretion",
    caption:
      "🛡 <b>No one will know</b>\n\n" +
      "No calls, no names, no traces on your phone — everything stays inside Telegram.\n\n✓ vanishing chat\n✓ silent notifications\n✓ a check that you're really talking to us\n\nBrowse with peace of mind 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🛡 How to spot the real us"], ["✦ View profiles"]],
  },
  today: {
    label: "✨ Free today",
    caption:
      "✨ <b>Plans for tonight?</b>\n\n" +
      "The catalogue shows who is free today. No need to wait for the weekend.\n\n✓ live availability\n✓ real photos\n✓ settled in a couple of messages\n\nSee who's free 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["✦ View profiles"], ["💎 Private catalogue"]],
  },
  elite: {
    label: "✨ Elite companions",
    caption:
      "👑 <b>A companion of your level</b>\n\n" +
      "For a dinner, a private event or a business trip — someone you're proud to be seen with.\n\n✓ style and manners\n✓ full confidentiality\n\nChoose yours 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["✦ View profiles"], ["💎 Private catalogue"]],
  },
  travel: {
    label: "✈️ Travel companion",
    caption:
      "✈️ <b>Don't fly alone</b>\n\n" +
      "Dubai, Moscow and beyond: a companion for the trip, with the details handled by the concierge.\n\n✓ profiles marked «travel»\n✓ all arranged in Telegram\n\nDiscuss the trip 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["✈️ Discuss the trip"], ["✦ View profiles"]],
  },
  verified: {
    label: "✅ Verified profiles",
    caption:
      "✅ <b>The photo is her. So is the meeting</b>\n\n" +
      "Profiles with real photos and live verification. No fakes, no stolen pictures.\n\n✓ profiles are checked\n✓ protection from fake accounts\n\nHow we verify 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🛡 How we verify"], ["✦ View profiles"]],
  },
  concierge: {
    label: "🛎 Personal concierge",
    caption:
      "🛎 <b>Just say what you'd like</b>\n\n" +
      "Restaurant, transfer, companion, a surprise — the concierge arranges the evening and asks nothing extra.\n\nSay it in one line 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🌙 Plan the evening"], ["✦ View profiles"]],
  },
  gift: {
    label: "🎁 Gift access",
    caption:
      "🎁 <b>A gift they'll remember</b>\n\n" +
      "Access to the private catalogue for a friend. Anonymous: they won't know who it's from.\n\nChoose a gift 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🎁 Choose a gift"], ["✦ View profiles"]],
  },
  vip: {
    label: "🥂 VIP evening",
    caption:
      "🥂 <b>An evening of the highest order</b>\n\n" +
      "When you want not just an evening but an impression. The first request gets the concierge's special attention.\n\nBook the evening 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🥂 Book the evening"], ["💎 Private catalogue"]],
  },
};

const AR: Record<string, PostCopy> = {
  girls: {
    label: "🔥 ملفات مباشرة",
    caption:
      "🔥 <b>تصفّح. اختر. راسِل.</b>\n\n" +
      "ملفات بصور حقيقية — بلا فلاتر ولا مفاجآت.\n\n✓ تعرف من متاحة اليوم\n✓ خصوصية كاملة داخل تيليجرام\n✓ كونسيرج دائمًا بالخدمة\n\nاضغط وتصفّح 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["✦ عرض الملفات"], ["💎 الكتالوج المغلق"]],
  },
  premium: {
    label: "💎 الكتالوج المغلق",
    caption:
      "💎 <b>ليس الجميع يدخل</b>\n\n" +
      "الكتالوج المغلق: نخبة النماذج ووجوه معروفة لا تجدها في القائمة العامة.\n\n✓ للخاصة فقط\n✓ سرية تامة\n\nاعرف كيف تدخل 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["💎 كيف أدخل"], ["✦ عرض الملفات"]],
  },
  evening: {
    label: "🥂 أمسية جاهزة",
    caption:
      "🥂 <b>صِف الأمسية بجملة واحدة</b>\n\n" +
      "«غدًا التاسعة، عشاء وما بعده» تكفي. الكونسيرج يرتّب المرافِقة والمطعم والتفاصيل.\n\n✓ بلا محادثات طويلة\n✓ بلا أسئلة محرجة\n\nجرّب 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🌙 صف الأمسية"], ["✦ عرض الملفات"]],
  },
  privacy: {
    label: "🛡 خصوصية كاملة",
    caption:
      "🛡 <b>لن يعرف أحد</b>\n\n" +
      "لا مكالمات ولا أسماء ولا آثار على هاتفك — كل شيء داخل تيليجرام.\n\n✓ محادثة تختفي\n✓ إشعارات صامتة\n✓ تأكُّد أنك تراسلنا نحن\n\nتصفّح باطمئنان 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🛡 كيف تميّزنا عن المزيّفين"], ["✦ عرض الملفات"]],
  },
  today: {
    label: "✨ متاحات اليوم",
    caption:
      "✨ <b>خطط لهذه الليلة؟</b>\n\n" +
      "الكتالوج يُظهر من هي متاحة اليوم. لا داعي لانتظار العطلة.\n\n✓ توفّر مباشر\n✓ صور حقيقية\n✓ يُحسَم في رسالتين\n\nشاهد من المتاحة 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["✦ عرض الملفات"], ["💎 الكتالوج المغلق"]],
  },
  elite: {
    label: "✨ نخبة المرافِقات",
    caption:
      "👑 <b>مرافِقة بمستواك</b>\n\n" +
      "لعشاء أو مناسبة خاصة أو رحلة عمل — من تفخر بالظهور معها.\n\n✓ أناقة وأخلاق\n✓ سرية تامة\n\nاختر مرافِقتك 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["✦ عرض الملفات"], ["💎 الكتالوج المغلق"]],
  },
  travel: {
    label: "✈️ مرافِقة السفر",
    caption:
      "✈️ <b>لا تسافر وحدك</b>\n\n" +
      "دبي وموسكو وغيرها: مرافِقة للرحلة، والتفاصيل على الكونسيرج.\n\n✓ ملفات عليها علامة «سفر»\n✓ كل شيء يُرتَّب في تيليجرام\n\nناقش الرحلة 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["✈️ ناقش الرحلة"], ["✦ عرض الملفات"]],
  },
  verified: {
    label: "✅ ملفات موثّقة",
    caption:
      "✅ <b>الصورة هي هي. واللقاء كذلك</b>\n\n" +
      "ملفات بصور حقيقية وتوثيق مباشر. بلا تزييف ولا صور مسروقة.\n\n✓ الملفات تُراجَع\n✓ حماية من الحسابات المزيّفة\n\nكيف نوثّق 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🛡 كيف نوثّق"], ["✦ عرض الملفات"]],
  },
  concierge: {
    label: "🛎 كونسيرج خاص",
    caption:
      "🛎 <b>قل فقط ما تريد</b>\n\n" +
      "مطعم، توصيل، مرافِقة، مفاجأة — الكونسيرج يرتّب الأمسية بلا أسئلة زائدة.\n\nقلها بجملة واحدة 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🌙 رتّب الأمسية"], ["✦ عرض الملفات"]],
  },
  gift: {
    label: "🎁 إهداء وصول",
    caption:
      "🎁 <b>هدية لا تُنسى</b>\n\n" +
      "وصول إلى الكتالوج المغلق لصديق. بسرّية: لن يعرف ممن.\n\nاختر هدية 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🎁 اختر هدية"], ["✦ عرض الملفات"]],
  },
  vip: {
    label: "🥂 أمسية VIP",
    caption:
      "🥂 <b>أمسية من الطراز الأول</b>\n\n" +
      "حين تريد انطباعًا لا مجرد أمسية. أول طلب يحظى باهتمام خاص من الكونسيرج.\n\nاحجز الأمسية 👇\n<i>Trump Curves · 18+</i>",
    buttons: [["🥂 احجز الأمسية"], ["💎 الكتالوج المغلق"]],
  },
};

const POST_COPY: Record<string, Record<string, PostCopy>> = { en: EN, ar: AR };

/** Localised label/caption/button-texts for a post, or null for Russian (use
 *  CHANNEL_POSTS directly) or an unknown key/language. */
export function postCopy(key: string, lang: string): PostCopy | null {
  return POST_COPY[lang]?.[key] ?? null;
}
