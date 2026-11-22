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

const SEE: PostButton = { text: "✦ Смотреть анкеты", app: "profiles" };
const CLUB: PostButton = { text: "💎 Закрытый каталог", app: "premium" };

export const CHANNEL_POSTS: ChannelPost[] = [
  {
    key: "girls",
    label: "🔥 Живые анкеты",
    caption:
      "🔥 <b>Листай. Выбирай. Пиши.</b>\n\n" +
      "Анкеты с настоящими фото — без фильтров и сюрпризов.\n\n✓ видно, кто свободен сегодня\n✓ всё анонимно, прямо в Telegram\n✓ консьерж всегда на связи\n\nЖми кнопку и смотри 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "premium",
    label: "💎 Закрытый каталог",
    caption:
      "💎 <b>Сюда попадают не все</b>\n\n" +
      "Закрытый каталог: ТОП-модели, медийные лица и блогеры, которых нет в открытом доступе.\n\n✓ только для своих\n✓ строгая конфиденциальность\n\nУзнай, как попасть 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "💎 Как попасть", app: "premium" }], [SEE]],
  },
  {
    key: "evening",
    label: "🥂 Вечер под ключ",
    caption:
      "🥂 <b>Опишите вечер одной фразой</b>\n\n" +
      "«Завтра в девять, ужин и продолжение» — этого достаточно. Спутницу, ресторан и детали консьерж соберёт сам.\n\n✓ без долгих переписок\n✓ без лишних вопросов\n\nПопробуйте 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🌙 Описать вечер", start: "evening" }], [SEE]],
  },
  {
    key: "privacy",
    label: "🛡 Полная анонимность",
    caption:
      "🛡 <b>Никто не узнает</b>\n\n" +
      "Ни звонков, ни имён, ни следов в телефоне: всё общение — внутри Telegram.\n\n✓ исчезающий чат\n✓ тихие уведомления\n✓ проверка, что вы пишете именно нам\n\nСмотрите спокойно 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🛡 Как отличить нас от подделок", app: "verify" }], [SEE]],
  },
  {
    key: "today",
    label: "✨ Свободны сегодня",
    caption:
      "✨ <b>Планы на вечер?</b>\n\n" +
      "В каталоге видно, кто свободен уже сегодня. Не нужно ждать выходных.\n\n✓ актуальная доступность\n✓ настоящие фото\n✓ всё решается в пару сообщений\n\nПосмотреть, кто свободен 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "elite",
    label: "✨ Элитный эскорт",
    caption:
      "👑 <b>Спутница вашего уровня</b>\n\n" +
      "Для ужина, закрытого события или деловой поездки — с ней не стыдно появиться где угодно.\n\n✓ стиль и манеры\n✓ полная конфиденциальность\n\nВыберите свою 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "travel",
    label: "✈️ Сопровождение в поездке",
    caption:
      "✈️ <b>Летите не один</b>\n\n" +
      "Дубай, Москва и другие города: спутница составит компанию в поездке, а детали возьмёт на себя консьерж.\n\n✓ анкеты с отметкой «выезд»\n✓ всё решается в Telegram\n\nОбсудить поездку 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "✈️ Обсудить поездку", start: "evening" }], [SEE]],
  },
  {
    key: "verified",
    label: "✅ Проверенные анкеты",
    caption:
      "✅ <b>На фото — она. И на встрече — она</b>\n\n" +
      "Анкеты с настоящими фото и подтверждением вживую. Без подделок и чужих снимков.\n\n✓ проверка анкет\n✓ защита от фейковых аккаунтов\n\nКак мы проверяем 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🛡 Как мы проверяем", app: "verify" }], [SEE]],
  },
  {
    key: "concierge",
    label: "🛎 Личный консьерж",
    caption:
      "🛎 <b>Просто скажите, чего хочется</b>\n\n" +
      "Ресторан, трансфер, спутница, сюрприз — консьерж соберёт вечер под ключ и не задаст лишних вопросов.\n\nНапишите одной фразой 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🌙 Собрать вечер", start: "evening" }], [SEE]],
  },
  {
    key: "gift",
    label: "🎁 Подарить доступ",
    caption:
      "🎁 <b>Подарок, который точно запомнят</b>\n\n" +
      "Доступ в закрытый каталог для друга. Анонимно: он не узнает, от кого.\n\nВыбрать подарок 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🎁 Выбрать подарок", start: "gift" }], [SEE]],
  },
  {
    key: "vip",
    label: "🥂 VIP-вечер",
    caption:
      "🥂 <b>Вечер по высшему разряду</b>\n\n" +
      "Когда нужен не просто вечер, а впечатление. Первому запросу консьерж уделит особое внимание.\n\nЗаказать вечер 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🥂 Заказать вечер", start: "evening" }], [CLUB]],
  },
];
