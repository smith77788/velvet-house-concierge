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

// The brand signature every ready-made post ends with.
const SIGN = "<b>Trump Curves</b> · <i>только для своих</i> · 18+";

// The posts follow one formula, the one strong Telegram channels use: a hook
// in the reader's own situation (the pain: lost time, a photo that lied, the
// fear of being found out, a wasted budget) → why it hurts → how the service
// removes it, with mechanics that really exist in the product (manual
// moderation, video verification badge, /vanish, /quiet, terms agreed in
// advance, payment only in the bot) → one calm call to action → signature.
//
// Hard limits (checked in channel-posts.test.ts): 18+ only, no explicit words,
// no prices for anything but catalogue access, no crude or demeaning language,
// no invented numbers, ≤ 1024 characters with tags.
export const CHANNEL_POSTS: ChannelPost[] = [
  {
    key: "girls",
    label: "⏳ Время не купишь",
    caption:
      "<b>Время не купишь. Но его можно не тратить</b>\n\n" +
      "<i>Не успел оглянуться — снова понедельник. Минус неделя, минус месяц. А идея нормально провести вечер в красивой компании так и остаётся идеей: нет времени на поиски, переписки и проверки.</i>\n\n" +
      "Поэтому мужчины выбирают <b>Trump Curves</b>:\n\n" +
      "<blockquote><b>Живые анкеты</b>\nнастоящие фото, параметры и кто свободен сегодня</blockquote>\n" +
      "<blockquote><b>Одно сообщение консьержу</b>\nобозначаешь пожелания — организацию берём на себя</blockquote>\n" +
      "<blockquote><b>Всё внутри Telegram</b>\nбез звонков, имён и лишних приложений</blockquote>\n\n" +
      "Выбор занимает минуту. <u>Остальное — наша работа</u>.\n\n" +
      SIGN,
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "premium",
    label: "💎 Каталоги и тарифы",
    caption:
      "<b>Каталоги для тех, кто ценит своё время</b>\n\n" +
      "<i>Один платёж — доступ навсегда. Без подписок, продлений и мелкого шрифта.</i>\n\n" +
      "<blockquote><b>💎 VIP · все города</b>\n" +
      "— закрытые анкеты во всех городах\n" +
      "— ТОП-модели и медийные лица, которых нет в открытом доступе\n" +
      "— новые анкеты видишь первым\n" +
      "— личный консьерж под твои запросы\n" +
      "<b>Доступ навсегда: {price_all}</b></blockquote>\n" +
      "<blockquote><b>🏙 Каталог твоего города</b>\n" +
      "— все закрытые анкеты одного города\n" +
      "— подбор под твой вечер\n" +
      "<b>Доступ навсегда: {price_city}</b></blockquote>\n\n" +
      "Стоимость встречи указана в анкете каждой модели — <u>заранее, без «уточним потом»</u>. " +
      "Анкеты проходят ручную модерацию. Оплата доступа — только в боте.\n\n" +
      SIGN,
    buttons: [[{ text: "💎 Открыть доступ", app: "premium" }], [SEE]],
  },
  {
    key: "evening",
    label: "🥂 Без лишних слов",
    caption:
      "<b>Без лишних слов и обязательств</b>\n\n" +
      "<blockquote><i>«Хочу приятную, ухоженную спутницу с хорошими манерами. Провести пару часов, расслабиться — и спокойно вернуться в свой ритм».</i></blockquote>\n\n" +
      "В Trump Curves так это и работает:\n" +
      "— никаких долгих переписок, если ты их не хочешь\n" +
      "— спутницы с безупречной внешностью и репутацией\n" +
      "— условия обсуждаются заранее, честно и прозрачно\n" +
      "— всё конфиденциально, без звонков и имён\n\n" +
      "Опиши вечер одной фразой — <b>консьерж</b> соберёт остальное.\n\n" +
      "<u>Отдохнул — и живёшь дальше так, как удобно тебе</u> 🤝\n\n" +
      SIGN,
    buttons: [[{ text: "🌙 Описать вечер", start: "evening" }], [SEE]],
  },
  {
    key: "privacy",
    label: "🛡 Никто не узнает",
    caption:
      "<b>Никто не узнает. Так устроен сервис</b>\n\n" +
      "<i>Первый вопрос, который нам задают: «Это точно останется между нами?» Правильный вопрос. Поэтому мы строили Trump Curves так, чтобы огласке было неоткуда взяться.</i>\n\n" +
      "<blockquote><b>Ни звонков, ни имён</b>\nвсё общение — только внутри Telegram</blockquote>\n" +
      "<blockquote><b>Исчезающий чат</b>\nкоманда /vanish — переписка удаляется сама</blockquote>\n" +
      "<blockquote><b>Тихие уведомления</b>\nкоманда /quiet — ничего не всплывёт на экране</blockquote>\n" +
      "<blockquote><b>Минимум данных</b>\nконтакты шифруем, храним только нужное — по 152-ФЗ</blockquote>\n\n" +
      "Конфиденциальность — <u>не опция, а основа</u> нашей работы.\n\n" +
      SIGN,
    buttons: [[{ text: "🛡 Как отличить нас от подделок", app: "verify" }], [SEE]],
  },
  {
    key: "today",
    label: "⚡️ Перезагрузка сегодня",
    caption:
      "<b>Отдыхать — тоже часть работы</b>\n\n" +
      "<i>Давай честно: спокойных времён не бывает. Сделки, новости, давление со всех сторон — голова занята, даже когда рабочий день давно закончился.</i>\n\n" +
      "Иногда верное решение — не контролировать всё ещё сильнее, а <b>грамотно перезагрузиться</b>.\n\n" +
      "Хороший вечер в красивой компании не решит вопросы экономики. Но вернёт азарт, энергию и желание брать больше.\n\n" +
      "В каталоге видно, <u>кто свободен уже сегодня</u>. Пара сообщений консьержу — и вечер собран.\n\n" +
      SIGN,
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "elite",
    label: "👑 Спутница твоего уровня",
    caption:
      "<b>Рядом с тобой — твой уровень</b>\n\n" +
      "<blockquote><i>Ужин с партнёрами, закрытое событие, выезд за город. Рядом должен быть человек, за которого не придётся краснеть ни секунды.</i></blockquote>\n\n" +
      "<blockquote><b>Стиль и манеры</b>\nуверенно держится в любом обществе</blockquote>\n" +
      "<blockquote><b>Разговор на равных</b>\nбизнес, искусство, путешествия — поддержит любую тему</blockquote>\n" +
      "<blockquote><b>Тактичность</b>\nни одного лишнего слова — никому</blockquote>\n\n" +
      "Каждая анкета проходит ручную модерацию — <u>мы отвечаем за тех, кого показываем</u>.\n\n" +
      "<b>Выбери свою — консьерж организует встречу.</b>\n\n" +
      SIGN,
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "travel",
    label: "✈️ Локация — не вопрос",
    caption:
      "<b>Москва, Дубай, Стамбул — это просто точка на карте</b>\n\n" +
      "<i>Ты можешь быть где угодно. Для нас это вопрос логистики, а не повод отказаться от хорошей компании.</i>\n\n" +
      "Анкеты с отметкой <b>«выезд»</b> готовы составить компанию в поездке: деловой выезд, отдых, мероприятие.\n\n" +
      "✈️ Понравилась спутница из другого города? Вопрос решается перелётом.\n\n" +
      "Билеты, трансфер, тайминг — <u>это вообще не твоя задача</u>. Ты выбираешь и отдыхаешь.\n\n" +
      "<b>Консьерж на связи</b> 🤝\n\n" +
      SIGN,
    buttons: [[{ text: "✈️ Обсудить поездку", start: "evening" }], [SEE]],
  },
  {
    key: "verified",
    label: "✅ Фото = реальность",
    caption:
      "<b>На фото — она. И на встрече — она</b>\n\n" +
      "<i>Ты освободил вечер и уже предвкушаешь встречу. А приезжает человек, которого ты видишь впервые: от анкеты остались только фотографии.</i>\n\n" +
      "Вечер потерян. И хуже всего — ощущение, что тебя держали за дурака.\n\n" +
      "Поэтому в Trump Curves иначе:\n\n" +
      "<blockquote><b>Ручная модерация</b>\nкаждую анкету проверяем до публикации</blockquote>\n" +
      "<blockquote><b>Видеопроверка</b>\nмодель подтверждает себя на видео — такие анкеты отмечены значком</blockquote>\n" +
      "<blockquote><b>Защита от подделок</b>\nлегко проверить, что ты пишешь именно нам</blockquote>\n\n" +
      "Ты должен получать <u>ровно то, что выбрал</u>.\n\n" +
      SIGN,
    buttons: [[{ text: "🛡 Как мы проверяем", app: "verify" }], [SEE]],
  },
  {
    key: "concierge",
    label: "🛎 Минимум действий",
    caption:
      "<b>Рациональный формат: минимум действий с твоей стороны</b>\n\n" +
      "<i>Можно листать каталог самому. А можно поручить это тому, кто знает каждую анкету.</i>\n\n" +
      "<blockquote><b>Индивидуальный подбор</b>\nконсьерж пришлёт несколько вариантов под твои предпочтения и условия</blockquote>\n" +
      "<blockquote><b>Вечер под ключ</b>\nстолик, машина и тайминг — заранее</blockquote>\n" +
      "<blockquote><b>Деликатно</b>\nбез лишних вопросов, всё внутри Telegram</blockquote>\n\n" +
      "От тебя нужно одно — <u>понимать, чего хочется сегодня</u>. Остальное — наша работа.\n\n" +
      "<b>Консьерж на связи круглосуточно.</b>\n\n" +
      SIGN,
    buttons: [[{ text: "🌙 Собрать вечер", start: "evening" }], [SEE]],
  },
  {
    key: "gift",
    label: "🎁 Подарить доступ",
    caption:
      "<b>Подарок для того, у кого всё есть</b>\n\n" +
      "<i>Часы, виски, гаджеты — всё это у него уже было. Удивить можно только впечатлением.</i>\n\n" +
      "Подари другу доступ в <b>закрытый каталог</b> Trump Curves.\n\n" +
      "<u>Анонимно</u>: он не узнает, от кого подарок, пока ты сам не скажешь. Только для получателей старше 18 лет.\n\n" +
      "Выбери подарок — остальное сделает бот.\n\n" +
      SIGN,
    buttons: [[{ text: "🎁 Выбрать подарок", start: "gift" }], [SEE]],
  },
  {
    key: "vip",
    label: "🥂 Высший разряд — дорого?",
    caption:
      "<b>Высший разряд — это дорого?</b>\n\n" +
      "<i>Дорого — это когда вкладываешь время, внимание и деньги, а результат непредсказуем.</i>\n\n" +
      "Ожидания не совпали, вечер не получился, ресурс ушёл впустую — вот <b>действительно нерациональные расходы</b>.\n\n" +
      "В Trump Curves логика другая:\n" +
      "<blockquote>согласуешь условия с консьержем → встреча подтверждена → получаешь ровно то, о чём договорились</blockquote>\n\n" +
      "Стоимость встречи видна в анкете заранее. Контроль над ситуацией — у тебя.\n\n" +
      "Если ценишь предсказуемый результат — <u>добро пожаловать</u> 🤝\n\n" +
      SIGN,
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
