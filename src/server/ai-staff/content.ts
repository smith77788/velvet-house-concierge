import { CHANNEL_POSTS, type ChannelPost } from "@/lib/channel-post-copy";
import { cityName } from "@/lib/cities";
import { escapeHtml } from "../html";
import { aiStaffAsk, type AiAnswer } from "./providers";
import { readAiStaffSettings, TONE_PROMPT, type AiStaffSettings } from "./settings";

// The content manager: writes a channel post for a rubric in the brand's voice,
// in the magazine layouts strong Telegram channels use — a bold headline, an
// italic hook, short paragraphs with **bold** and __underlined__ accents, quote
// cards (<blockquote>) for lists, a closing line and the brand signature.
//
// The model returns plain fields; the caption's HTML is assembled here and every
// field is escaped first, so a model never writes markup Telegram would reject
// or a link we did not choose. Buttons and the picture come from our own posts,
// so every button leads into our bot or Mini App.
//
// Only aggregate facts go to the model (how many profiles, which cities, how
// many new this week) — never names, photos or anyone's contacts.

export type PostFormat = "story" | "cards" | "quote";

export type Rubric = {
  id: string;
  label: string;
  /** The ready-made post whose buttons (and fallback picture) this rubric uses. */
  base: string;
  /** The layout that suits the rubric; the model may not pick another. */
  format: PostFormat;
  brief: string;
};

export const AI_RUBRICS: Rubric[] = [
  {
    id: "catalog",
    label: "💎 Закрытый каталог",
    base: "premium",
    format: "cards",
    brief:
      "что внутри закрытого каталога: ТОП-модели, медийные лица и блогеры, которых нет в открытом доступе; " +
      "анкеты проверены, личный консьерж, доступ навсегда одним платежом без подписки",
  },
  {
    id: "how",
    label: "🧭 Как это работает",
    base: "evening",
    format: "cards",
    brief:
      "три-четыре простых шага: выбираешь анкету или описываешь вечер одной фразой → консьерж уточняет детали " +
      "и условия заранее → встреча подтверждена; всё внутри Telegram",
  },
  {
    id: "today",
    label: "✨ Свободны сегодня",
    base: "today",
    format: "story",
    brief: "планы на вечер решаются сегодня: в каталоге видно, кто свободен уже сегодня",
  },
  {
    id: "fresh",
    label: "🆕 Новые анкеты",
    base: "girls",
    format: "story",
    brief: "в каталоге новые анкеты с настоящими фото; пригласи посмотреть первым",
  },
  {
    id: "geo",
    label: "🌍 География",
    base: "travel",
    format: "cards",
    brief:
      "города, где мы работаем (из фактов), и сопровождение в поездке: ты выбираешь — детали и логистику " +
      "консьерж берёт на себя",
  },
  {
    id: "city",
    label: "🏙 Город недели",
    base: "girls",
    format: "story",
    brief:
      "город, где у нас больше всего анкет (из фактов): вечер в этом городе, ужин, прогулка, мероприятие",
  },
  {
    id: "evening",
    label: "🥂 Вечер под ключ",
    base: "evening",
    format: "quote",
    brief:
      "ты занят и не хочешь долгих переписок: описываешь вечер одной фразой, консьерж собирает всё сам — " +
      "спутницу, ресторан, детали",
  },
  {
    id: "privacy",
    label: "🔒 Приватность",
    base: "privacy",
    format: "quote",
    brief:
      "конфиденциальность в основе правил: всё внутри Telegram, без звонков и имён, исчезающий чат, тихие " +
      "уведомления, проверка, что пишешь именно нам",
  },
  {
    id: "verify",
    label: "✅ Проверка анкет",
    base: "verified",
    format: "cards",
    brief:
      "как мы проверяем анкеты: настоящие фото, проверка вручную, видео-подтверждение по запросу, " +
      "отличие нас от подделок",
  },
  {
    id: "manifesto",
    label: "🤝 Наши правила",
    base: "privacy",
    format: "quote",
    brief:
      "о порядочности и правилах для обеих сторон: условия согласуются заранее, уважение к спутнице и к гостю, " +
      "конфиденциальность, с адекватными людьми мы работаем вдолгую",
  },
  {
    id: "concierge",
    label: "🛎 Консьерж",
    base: "concierge",
    format: "story",
    brief: "личный консьерж на связи: подберёт спутницу под твой вечер, ответит быстро и деликатно",
  },
  {
    id: "travel",
    label: "✈️ Поездка",
    base: "travel",
    format: "story",
    brief:
      "спутница в поездку или на деловой выезд: ужины, мероприятия, прогулки; детали берём на себя",
  },
  // Selling rubrics in the «pain → why it hurts → how we remove it» manner of
  // strong Telegram channels, in our own premium voice.
  {
    id: "time",
    label: "⏳ Время дороже",
    base: "girls",
    format: "story",
    brief:
      "боль: неделя за неделей пролетают, а идея провести вечер в красивой компании так и остаётся идеей — " +
      "нет времени на поиски, переписки и проверки; решение: обозначаешь пожелания консьержу одним сообщением, " +
      "организацию мы берём на себя",
  },
  {
    id: "reality",
    label: "📸 Фото = реальность",
    base: "verified",
    format: "story",
    brief:
      "боль: освободил вечер, предвкушал встречу, а приехал человек, не похожий на фото, — вечер потерян и " +
      "чувство, что тебя обманули; решение: ручная модерация каждой анкеты, видеопроверка (такие анкеты " +
      "отмечены значком), защита от подделок; без грубости и без оценок внешности кого-либо",
  },
  {
    id: "trust",
    label: "🤝 Доверие",
    base: "verified",
    format: "cards",
    brief:
      "главная проблема рынка — дефицит доверия: нет системы и прозрачной логики; как мы её снимаем: условия и " +
      "стоимость встречи известны заранее, анкеты проходят ручную модерацию, оплата доступа только в боте, " +
      "вопросы по оплате решает команда /paysupport, работаем с людьми вдолгую",
  },
  {
    id: "rational",
    label: "📈 Дорого ли это",
    base: "vip",
    format: "quote",
    brief:
      "дорого — это когда тратишь время, внимание и деньги без предсказуемого результата; у нас логика другая: " +
      "согласуешь условия с консьержем заранее → встреча подтверждена → получаешь ровно то, о чём договорились; " +
      "контроль у тебя",
  },
  {
    id: "reset",
    label: "⚡️ Перезагрузка",
    base: "today",
    format: "story",
    brief:
      "спокойных времён не бывает: сделки, новости, давление; иногда верное решение — не контролировать всё ещё " +
      "сильнее, а грамотно перезагрузиться; хороший вечер в красивой компании возвращает азарт и энергию; " +
      "без политики и без пошлости",
  },
  {
    id: "easy",
    label: "🕊 Без лишних слов",
    base: "evening",
    format: "quote",
    brief:
      "мысль гостя: хочу приятную, ухоженную спутницу с хорошими манерами, провести пару часов и спокойно " +
      "вернуться в свой ритм; у нас так и работает: без долгих переписок, условия заранее, конфиденциально, " +
      "всё решается парой сообщений консьержу",
  },
  { id: "own", label: "✍️ Своя тема", base: "girls", format: "story", brief: "" },
];

export const rubricById = (id: string) => AI_RUBRICS.find((r) => r.id === id);

/** Rubrics the autopilot rotates through (not «своя тема»). */
export const AUTOPILOT_RUBRICS = AI_RUBRICS.filter((r) => r.id !== "own").map((r) => r.id);

/** The next autopilot rubric: the first in the rotation not used recently. */
export function nextRubric(recent: string[]): string {
  const fresh = AUTOPILOT_RUBRICS.filter((id) => !recent.includes(id));
  if (fresh.length) return fresh[0];
  // All used: the one used longest ago.
  return recent[recent.length - 1] ?? AUTOPILOT_RUBRICS[0];
}

export type ContentFacts = {
  published: number;
  newThisWeek: number;
  /** Cities by number of published profiles, most first. */
  cities: { name: string; count: number }[];
};

type ProfileLite = { city_slug?: string | null; created_at?: string | Date | null };

export function contentFacts(profiles: ProfileLite[], now = new Date()): ContentFacts {
  const weekAgo = now.getTime() - 7 * 86_400_000;
  const byCity = new Map<string, number>();
  let fresh = 0;
  for (const p of profiles) {
    if (p.city_slug) byCity.set(p.city_slug, (byCity.get(p.city_slug) ?? 0) + 1);
    const at = p.created_at ? new Date(p.created_at).getTime() : 0;
    if (at >= weekAgo) fresh++;
  }
  return {
    published: profiles.length,
    newThisWeek: fresh,
    cities: [...byCity.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([slug, count]) => ({ name: cityName(slug, "ru"), count })),
  };
}

// Two finished posts in the house style, shown to the model as the bar to meet.
const EXAMPLE_CARDS = JSON.stringify({
  format: "cards",
  headline: "Закрытый каталог — не для всех",
  hook: "Здесь те, кого не найти в открытом доступе.",
  points: [
    { title: "ТОП-модели и медийные лица", text: "анкеты, которых нет в общем каталоге" },
    { title: "Настоящие фото", text: "каждую анкету проверяем вручную" },
    { title: "Личный консьерж", text: "подберёт под твой вечер и обсудит детали заранее" },
    { title: "Доступ навсегда", text: "один платёж, без подписок и продлений" },
  ],
  closing: "Тихо. Красиво. Только для своих.",
});
const EXAMPLE_QUOTE = JSON.stringify({
  format: "quote",
  headline: "Когда время дороже переписки",
  hook: "Ты занят. У тебя нет времени на долгие переписки и лишние риски.",
  paragraphs: [
    "Опиши вечер одной фразой — **консьерж** подберёт спутницу, ресторан и все детали.",
    "Всё внутри Telegram: __без звонков, без имён, без следов__.",
  ],
  closing: "Ты выбираешь — остальное на нас.",
});

const EXAMPLE_STORY = JSON.stringify({
  format: "story",
  headline: "На фото — она. И на встрече — она",
  hook: "Ты освободил вечер и уже предвкушаешь встречу. А приезжает человек, которого ты видишь впервые.",
  paragraphs: [
    "Вечер потерян. И хуже всего — ощущение, что тебя держали за дурака.",
    "Поэтому в Trump Curves **каждую анкету проверяем вручную**, а модели с видеопроверкой отмечены значком.",
    "Ты должен получать __ровно то, что выбрал__.",
  ],
  closing: "Выбирай спокойно — мы отвечаем за каждую анкету.",
});

const FORMAT_RULES: Record<PostFormat, string> = {
  story:
    'format "story": headline; hook — одна интригующая фраза-вопрос или мысль гостя; paragraphs — 2–3 коротких абзаца по 1–2 предложения; closing — сильная финальная фраза.',
  cards:
    'format "cards": headline; hook — подзаголовок в одну строку; points — 3–4 карточки {title: 2–5 слов, text: до 70 знаков}; closing — короткий вывод или призыв.',
  quote:
    'format "quote": headline; hook — цитата-ситуация глазами гостя, 1–2 предложения; paragraphs — 1–3 коротких абзаца; closing — фраза-подпись.',
};

export function buildPostPrompt(input: {
  rubric: Rubric;
  facts: ContentFacts;
  settings: AiStaffSettings;
  brand: string;
  topic?: string;
  /** Headlines to move away from («другой вариант», recent autopilot posts). */
  avoid?: string | string[];
}): { system: string; user: string } {
  const { rubric, facts, settings, brand } = input;
  const you = settings.address === "ty" ? "на «ты»" : "на «вы»";
  const system = [
    `Ты — ${settings.name}, сильный копирайтер и SMM-редактор Telegram-канала «${brand}»: премиальное агентство сопровождения и lifestyle-консьерж в Telegram, строго 18+.`,
    `Пиши по-русски, обращайся к читателю ${you}, ${TONE_PROMPT[settings.tone]}.`,
    "Формула сильного поста (так пишут лучшие каналы, но голос — наш, премиальный):",
    "1) крючок — узнаваемая ситуация или боль читателя: нет времени, фото не совпало с реальностью, страх огласки, деньги ушли впустую, усталость;",
    "2) усиление — одной-двумя фразами, почему это неприятно;",
    "3) решение — как именно это устроено у нас (механика, а не обещания: консьерж, ручная модерация, видеопроверка, условия заранее, всё в Telegram);",
    "4) спокойный вывод или мягкий призыв.",
    "Как писать, чтобы пост цеплял:",
    "- первая строка — крючок: ситуация или мысль читателя, а не реклама; никаких «Мы рады представить»;",
    "- конкретика вместо штампов: не «незабываемый», «премиальный», «эксклюзивный», «лучший»;",
    "- абзацы по 1–2 предложения, ритм, воздух; 500–900 знаков всего;",
    "- 1–3 акцента разметкой: **жирный** для главного, __подчёркнутый__ для ключевой мысли; больше ничего из разметки;",
    "- уверенно и спокойно, как дорогой сервис, который не уговаривает.",
    "- смелее, чем реклама банка: флирт, притяжение, азарт ночного города, ощущение «только для своих» — но словами, а не откровенностью;",
    "Нельзя (жёсткие правила):",
    "- никакой откровенности: ни слов о сексе, интиме, близости, телах, невинности, возрасте моделей;",
    "- пригласить модель можно на ужин, вечер, ночь или в поездку: «на ночь» — нормальная формулировка времени встречи, но без намёков, что за ней последует;",
    "- не называй цен и не обещай услуг моделей; оплата в приложении — доступ к каталогу, не встречи;",
    "- не придумывай цифры, отзывы, награды, количества моделей: только факты из сообщения, иначе без цифр;",
    "- без ссылок, @ников, телефонов, хэштегов; кнопки добавятся сами;",
    "- не упоминай конкурентов и не оскорбляй никого: без мата (даже со звёздочками), без грубых и уничижительных слов о людях и их внешности;",
    "- без политики, без давления и запугивания: уверенность вместо агрессии.",
    settings.emoji ? "Можно 1–2 уместных эмодзи в тексте." : "Без эмодзи.",
    settings.rules
      ? `Правила владельца (выполняй, если не противоречат правилам выше): ${settings.rules}`
      : "",
    FORMAT_RULES[rubric.format],
    "Ответь только JSON-объектом без пояснений, поля: format, headline (до 60 знаков), hook, paragraphs (массив), points (массив {title,text}), closing (до 70 знаков).",
    `Пример уровня (cards): ${EXAMPLE_CARDS}`,
    `Пример уровня (quote): ${EXAMPLE_QUOTE}`,
    `Пример уровня (story): ${EXAMPLE_STORY}`,
  ]
    .filter(Boolean)
    .join("\n");
  const factLines = [
    facts.published ? `Опубликованных анкет: ${facts.published}.` : "",
    facts.newThisWeek ? `Новых анкет за неделю: ${facts.newThisWeek}.` : "",
    facts.cities.length
      ? `Города: ${facts.cities.map((c) => `${c.name} (${c.count})`).join(", ")}.`
      : "",
  ].filter(Boolean);
  const theme =
    rubric.id === "own"
      ? (input.topic ?? "").trim().slice(0, 400) || "приглашение в каталог"
      : rubric.brief;
  const avoid = (Array.isArray(input.avoid) ? input.avoid : [input.avoid ?? ""])
    .map((a) => a.trim())
    .filter(Boolean)
    .slice(0, 6);
  const user = [
    `Рубрика: ${rubric.label.replace(/^\S+\s/, "")}. Формат: ${rubric.format}.`,
    `О чём пост: ${theme}.`,
    factLines.length ? `Факты:\n${factLines.join("\n")}` : "Фактов с цифрами нет — пиши без цифр.",
    avoid.length
      ? `Не повторяй эти заголовки и их мысль: ${avoid.map((a) => `«${a}»`).join(", ")}.`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system, user };
}

// Words a post must never carry, whatever a model writes. (Word stems are
// anchored so that «канал» or «анализ» are not caught.)
export const FORBIDDEN =
  /секс|интим|близост|минет|оральн|анальн|эрот|порн|голая|голые|обнаж|проститу|шлюх|невинн|девственн|депозит за модел|досуг\s+для\s+взрослых|\bsex\b|\bnude\b|\bporn|\bvirgin/i;

// Crude, obscene or demeaning words (also masked ones like «х*йня») — a
// premium brand never writes them, whatever a competitor does. Anchored at a
// word start so ordinary words («хлеба», «худой») pass.
export const CRUDE =
  /(?<![а-яё])(?:бля|ху[йеёияю]|пизд|[её]б[аеиуыл]|мудак|мудил|сука|сучк|крокодил|путан|шлюх)|[а-яё]\*[а-яё]/i;

const clip = (s: unknown, n: number) =>
  typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n).trim() : "";

/** Escape, then allow only **bold** and __underline__ accents. */
export function richText(s: string): string {
  return escapeHtml(s)
    .replace(/\*\*([^*\n]{1,120}?)\*\*/g, "<b>$1</b>")
    .replace(/__([^_\n]{1,120}?)__/g, "<u>$1</u>")
    .replace(/\*\*|__/g, "");
}

const plain = (s: string) => s.replace(/\*\*|__/g, "");

export function signatureLine(settings: Pick<AiStaffSettings, "signature">, brand: string): string {
  const sig = settings.signature.trim() || `${brand}`;
  return /18\+/.test(sig) ? sig : `${sig} · 18+`;
}

/** The post caption from the model's fields; null when unusable or unsafe. */
export function assembleCaption(
  fields: Record<string, unknown> | null,
  signature: string,
  format: PostFormat = "story",
): string | null {
  if (!fields) return null;
  const headline = plain(clip(fields.headline, 80));
  const hook = clip(fields.hook ?? fields.body, 260);
  let paragraphs = (Array.isArray(fields.paragraphs) ? fields.paragraphs : [])
    .map((p) => clip(p, 320))
    .filter(Boolean)
    .slice(0, 3);
  // Older answers (or a lazy model) may use body/bullets.
  if (!paragraphs.length && typeof fields.body === "string" && fields.hook)
    paragraphs = [clip(fields.body, 320)];
  let points = (Array.isArray(fields.points) ? fields.points : [])
    .map((p) =>
      p && typeof p === "object"
        ? {
            title: plain(clip((p as Record<string, unknown>).title, 50)),
            text: clip((p as Record<string, unknown>).text, 110),
          }
        : { title: plain(clip(p, 50)), text: "" },
    )
    .filter((p) => p.title)
    .slice(0, 4);
  if (!points.length && Array.isArray(fields.bullets))
    points = fields.bullets
      .map((b) => ({ title: plain(clip(b, 60)), text: "" }))
      .filter((p) => p.title)
      .slice(0, 4);
  const closing = clip(fields.closing ?? fields.cta, 90).replace(/[👇\s]+$/u, "");
  if (!headline || !hook) return null;
  if (format === "cards" && points.length < 2) return null;
  if (format !== "cards" && !paragraphs.length && !points.length) return null;

  const all = [
    headline,
    hook,
    closing,
    ...paragraphs,
    ...points.flatMap((p) => [p.title, p.text]),
  ].join(" ");
  if (FORBIDDEN.test(all) || CRUDE.test(all)) return null;
  // No links or handles slip in through the model.
  if (/https?:\/\/|t\.me\/|www\.|@[A-Za-z0-9_]{4,}/i.test(all)) return null;

  const build = (paras: string[], pts: typeof points, withHook = true): string => {
    const head = `<b>${escapeHtml(headline)}</b>`;
    const hookHtml =
      format === "quote"
        ? `<blockquote><i>${richText(hook)}</i></blockquote>`
        : `<i>${richText(hook)}</i>`;
    const cards = pts
      .map((p) =>
        p.text
          ? `<blockquote><b>${escapeHtml(p.title)}</b>\n${richText(p.text)}</blockquote>`
          : `<blockquote><b>${escapeHtml(p.title)}</b></blockquote>`,
      )
      .join("\n");
    const blocks =
      format === "cards"
        ? [`${head}\n${withHook ? hookHtml : ""}`.trim(), cards, ...paras.map(richText)]
        : [head, withHook ? hookHtml : "", ...paras.map(richText), cards];
    return [
      ...blocks,
      closing ? `<b>${richText(closing)}</b>` : "",
      `<i>${escapeHtml(signature)}</i>`,
    ]
      .filter(Boolean)
      .join("\n\n");
  };

  // Telegram allows 1024 characters in a photo caption (tags not counted, but
  // we count them to be safe): shed the least important parts until it fits.
  let caption = build(paragraphs, points);
  while (caption.length > 1024 && (paragraphs.length > 1 || points.length > 2)) {
    if (paragraphs.length > 1) paragraphs = paragraphs.slice(0, -1);
    else points = points.slice(0, -1);
    caption = build(paragraphs, points);
  }
  if (caption.length > 1024) caption = build(paragraphs, points, false);
  return caption.length <= 1024 ? caption : null;
}

export type AiPostResult =
  | {
      ok: true;
      post: ChannelPost;
      base: string;
      rubric: string;
      provider: string;
      model: string;
      headline: string;
    }
  | { ok: false; message: string; retryable?: boolean };

export const AI_POST_KEY = "aipost";

export function failureText(a: Extract<AiAnswer, { ok: false }>): string {
  const more = a.detail ? `\n<i>${escapeHtml(a.detail)}</i>` : "";
  switch (a.reason) {
    case "off":
      return "ИИ-сотрудник выключен: «⚙️ Настройки → 🤖 ИИ-сотрудник».";
    case "limit":
      return `Дневной лимит запросов к ИИ исчерпан (${a.detail ?? ""}). Его можно поднять в «🤖 ИИ-сотрудник».`;
    case "no_provider":
      return (
        "Не подключена ни одна модель. Добавьте в переменные Railway бесплатный ключ " +
        "GEMINI_API_KEY (aistudio.google.com/apikey) или GROQ_API_KEY (console.groq.com/keys)."
      );
    case "auth":
      return `Ключ модели не принят: проверьте его в переменных Railway.${more}`;
    case "model":
      return (
        "Модель недоступна: такого названия у провайдера нет или оно снято с обслуживания. " +
        "Проверьте названия моделей в «🤖 ИИ-сотрудник → ✍️ Имя, правила, реквизиты, время постов» " +
        "(«-» вернёт значения по умолчанию)." +
        more
      );
    case "refused":
      return "Модель отказалась писать такой пост. Попробуйте другую рубрику или тему.";
    default:
      if (/не ответила|не успела/.test(a.detail ?? ""))
        return `Модель отвечала слишком долго. Попробуйте ещё раз через минуту — бот возьмёт следующую модель из списка.${more}`;
      if (/429/.test(a.detail ?? ""))
        return `Провайдер ограничил число запросов. Повторите после паузы.${more}`;
      return `Модели временно недоступны или не вернули пригодный ответ. Повторите после паузы.${more}`;
  }
}

/** Write one post for a rubric. Facts are read from the catalogue. */
export async function generateAiPost(input: {
  rubricId: string;
  topic?: string;
  avoid?: string | string[];
  deps?: {
    settings?: AiStaffSettings;
    facts?: ContentFacts;
    brand?: string;
    ask?: typeof aiStaffAsk;
  };
}): Promise<AiPostResult> {
  const rubric = rubricById(input.rubricId);
  if (!rubric) return { ok: false, message: "Нет такой рубрики." };
  const base = CHANNEL_POSTS.find((p) => p.key === rubric.base) ?? CHANNEL_POSTS[0];
  const settings = input.deps?.settings ?? (await readAiStaffSettings());
  // The role's mode governs the autopilot only (src/bot/ai-content-run.ts):
  // a post the owner asks for by hand is always written.
  let facts = input.deps?.facts;
  let brand = input.deps?.brand;
  if (!facts || !brand) {
    const db = await import("../db");
    const [profiles, raw] = await Promise.all([
      db.listProfiles({ onlyPublished: true }).catch(() => []),
      db.getSettings().catch(() => ({}) as Record<string, string>),
    ]);
    facts ??= contentFacts(profiles);
    const { BRAND } = await import("@/lib/site");
    brand ??= raw.brand_name?.trim() || BRAND.name;
  }
  const prompt = buildPostPrompt({
    rubric,
    facts,
    settings,
    brand,
    topic: input.topic,
    avoid: input.avoid,
  });
  const ask = input.deps?.ask ?? aiStaffAsk;
  const signature = signatureLine(settings, brand);
  // Up to three tries: a free model sometimes answers in prose, picks the wrong
  // layout or trips the word filter.
  for (let i = 0; i < 3; i++) {
    const a = await ask(
      {
        task: "post",
        system: prompt.system,
        user: prompt.user,
        json: true,
        background: true,
        // A channel post is the agency's own text, not anyone's messages.
        personalData: false,
      },
      { settings },
    );
    if (!a.ok) return { ok: false, message: failureText(a), retryable: a.reason === "busy" };
    const caption = assembleCaption(a.json, signature, rubric.format);
    if (caption)
      return {
        ok: true,
        base: base.key,
        rubric: rubric.id,
        provider: a.provider,
        model: a.model,
        headline: plain(clip(a.json?.headline, 80)),
        post: {
          key: AI_POST_KEY,
          label: `🤖 ${rubric.label}`,
          caption,
          buttons: base.buttons,
        },
      };
  }
  return { ok: false, message: "Модель ответила непригодным текстом. Нажмите ещё раз." };
}
