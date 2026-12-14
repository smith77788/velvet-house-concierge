// The visual «what to send» catalogue (Mini App /send) and the bot's inline
// mode share these lists. The Mini App shows them as pictures; a tap puts
// «@bot #<id>» into the chat's input field, and the inline answer to «#<id>»
// is exactly that one ready post — so the category and the post are chosen in
// the app, and only the final tap sends.

/** Prefix of an inline query that asks for one exact result by its id. */
export const PICK_PREFIX = "#";

/** Ready-made posts (keys match CHANNEL_POSTS and public/promo/<key>.jpg). */
export const SHARE_POSTS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "girls", label: "Время не купишь" },
  { key: "today", label: "Перезагрузка сегодня" },
  { key: "premium", label: "Закрытый каталог" },
  { key: "elite", label: "Спутница твоего уровня" },
  { key: "evening", label: "Без лишних слов" },
  { key: "vip", label: "Высший разряд — дорого?" },
  { key: "travel", label: "Локация — не вопрос" },
  { key: "verified", label: "Фото = реальность" },
  { key: "privacy", label: "Никто не узнает" },
  { key: "concierge", label: "Минимум действий" },
  { key: "gift", label: "Подарить доступ" },
];

/**
 * Service sections. `id` is the inline result id; `img` is the card picture in
 * public/promo/card. «Анкеты по городам» lives with the profiles, not here.
 */
export const SHARE_SECTIONS: ReadonlyArray<{
  id: string;
  img: string;
  title: string;
  desc: string;
}> = [
  {
    id: "premium",
    img: "premium",
    title: "Закрытый каталог",
    desc: "ТОП-модели и медийные лица не из открытого доступа",
  },
  {
    id: "match",
    img: "match",
    title: "Подбор под вкус",
    desc: "Пара вопросов — консьерж подберёт спутниц",
  },
  {
    id: "services",
    img: "services",
    title: "Что устроит консьерж",
    desc: "Ужин, поездка, событие — под ключ",
  },
  {
    id: "evening",
    img: "evening",
    title: "Вечер одной фразой",
    desc: "Описать вечер — консьерж подберёт всё сам",
  },
  { id: "gift:buy", img: "gift", title: "Подарить доступ", desc: "Анонимный подарок другу" },
  {
    id: "guarantee",
    img: "guarantee",
    title: "Приватность",
    desc: "Анонимность и проверка анкет вживую",
  },
  {
    id: "faq",
    img: "faq",
    title: "Как это работает",
    desc: "Доступ, оплата, приватность, встречи",
  },
  {
    id: "check",
    img: "check",
    title: "Как отличить от подделок",
    desc: "Проверка контакта, ссылки или карты",
  },
  {
    id: "join",
    img: "join",
    title: "Для моделей и агентств",
    desc: "Разместить анкету в каталоге",
  },
];

/**
 * Quick profile collections (inline ids qf:*), each sent as one card with a
 * cover photo. `match` mirrors the bot's filterCards; the bot only answers a
 * collection with at least two profiles, so the app shows it from two up.
 */
export const SHARE_SLICES: ReadonlyArray<{
  id: string;
  title: string;
  note: string;
  match: (p: {
    availability: string;
    top: boolean;
    featured: boolean;
    travelAvailable: boolean;
  }) => boolean;
}> = [
  {
    id: "qf:free",
    title: "Свободны сегодня",
    note: "Кто может встретиться уже сегодня",
    match: (p) => p.availability === "available",
  },
  {
    id: "qf:top",
    title: "Топ недели",
    note: "Самые востребованные анкеты",
    match: (p) => p.top || p.featured,
  },
  {
    id: "qf:travel",
    title: "Готовы к поездке",
    note: "Сопровождение в путешествии",
    match: (p) => p.travelAvailable,
  },
];

/** Fewest profiles a collection needs before it can be sent. */
export const SLICE_MIN = 2;

export type ShareCategory = "profiles" | "posts" | "menu";

export function shareCategory(v: unknown): ShareCategory {
  return v === "posts" || v === "menu" ? v : "profiles";
}

/** The inline query that brings back exactly one result. */
export function pickQuery(id: string): string {
  return `${PICK_PREFIX}${id}`;
}

/** The result id asked for by «#<id>», or null for an ordinary query. */
export function pickedId(query: string): string | null {
  const q = query.trim();
  if (!q.startsWith(PICK_PREFIX)) return null;
  const id = q.slice(PICK_PREFIX.length).trim();
  return /^[\w:.-]{1,80}$/.test(id) ? id : null;
}
