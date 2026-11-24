import { CHANNEL_POSTS, type ChannelPost } from "@/lib/channel-post-copy";
import { cityName } from "@/lib/cities";
import { escapeHtml } from "../html";
import { aiStaffAsk, type AiAnswer } from "./providers";
import { readAiStaffSettings, TONE_PROMPT, type AiStaffSettings } from "./settings";

// The content manager: writes a channel post for a rubric in the brand's voice.
// The model returns plain fields (headline, body, bullets, call to action) and
// the caption's HTML is assembled here, escaped — a model never writes markup
// that Telegram would reject or a link we did not choose. Buttons and the
// picture come from the ready-made post the rubric is based on, so every
// button leads into our own bot or Mini App.
//
// Only aggregate facts go to the model (how many profiles, which cities, how
// many new this week) — never names, photos or anyone's contacts.

export type Rubric = {
  id: string;
  label: string;
  /** The ready-made post whose buttons and picture this rubric uses. */
  base: string;
  brief: string;
};

export const AI_RUBRICS: Rubric[] = [
  {
    id: "today",
    label: "✨ Свободны сегодня",
    base: "today",
    brief: "в каталоге видно, кто свободен уже сегодня; пригласи посмотреть и выбрать вечер",
  },
  {
    id: "fresh",
    label: "🆕 Новые анкеты",
    base: "girls",
    brief: "в каталоге появились новые анкеты с настоящими фото; пригласи посмотреть",
  },
  {
    id: "city",
    label: "🏙 Город недели",
    base: "girls",
    brief:
      "расскажи о городе, где у нас больше всего анкет, и пригласи выбрать спутницу на вечер там",
  },
  {
    id: "evening",
    label: "🥂 Вечер под ключ",
    base: "evening",
    brief:
      "гость описывает вечер одной фразой, консьерж собирает всё сам: спутницу, ресторан, детали",
  },
  {
    id: "privacy",
    label: "🛡 Анонимность",
    base: "privacy",
    brief:
      "всё общение внутри Telegram, без звонков и имён; тихие уведомления; проверка, что пишешь именно нам",
  },
  {
    id: "premium",
    label: "💎 Закрытый каталог",
    base: "premium",
    brief:
      "закрытый каталог: ТОП-модели, медийные лица и блогеры, которых нет в открытом доступе; доступ навсегда одним платежом",
  },
  {
    id: "travel",
    label: "✈️ Поездка",
    base: "travel",
    brief:
      "сопровождение в поездке или на деловом выезде: спутница для ужинов, мероприятий и прогулок",
  },
  {
    id: "concierge",
    label: "🛎 Консьерж",
    base: "concierge",
    brief:
      "личный консьерж на связи: подберёт спутницу и детали вечера, ответит быстро и деликатно",
  },
  {
    id: "own",
    label: "✍️ Своя тема",
    base: "girls",
    brief: "",
  },
];

export const rubricById = (id: string) => AI_RUBRICS.find((r) => r.id === id);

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

export function buildPostPrompt(input: {
  rubric: Rubric;
  facts: ContentFacts;
  settings: AiStaffSettings;
  brand: string;
  topic?: string;
  /** A previous headline to move away from («другой вариант»). */
  avoid?: string;
}): { system: string; user: string } {
  const { rubric, facts, settings, brand } = input;
  const system = [
    `Ты — ${settings.name}, контент-менеджер Telegram-канала «${brand}»: премиальное агентство сопровождения и lifestyle-консьерж в Telegram, строго 18+.`,
    `Пиши по-русски, ${TONE_PROMPT[settings.tone]}.`,
    "Правила, которые нельзя нарушать:",
    "- никакой откровенности, намёков на интим, слов о сексе и телах; только сопровождение, вечер, ужин, поездка, приватность, сервис;",
    "- не называй цен и не обещай услуг моделей; оплата в приложении — это доступ к каталогу, не встречи;",
    "- не придумывай цифры, отзывы, награды и факты: используй только факты из сообщения, а если их нет — пиши без цифр;",
    "- без ссылок, @ников, телефонов и хэштегов; кнопки добавятся сами;",
    settings.emoji ? "- можно 1–3 уместных эмодзи;" : "- без эмодзи;",
    settings.rules
      ? `Правила владельца (выполняй, если не противоречат правилам выше): ${settings.rules}`
      : "",
    "Ответь только JSON-объектом без пояснений:",
    '{"headline":"заголовок до 60 символов","body":"1–2 коротких предложения до 260 символов","bullets":["до 3 коротких пунктов до 50 символов"],"cta":"призыв к действию до 40 символов"}',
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
  const user = [
    `Рубрика: ${rubric.label.replace(/^\S+\s/, "")}.`,
    `О чём пост: ${theme}.`,
    factLines.length ? `Факты:\n${factLines.join("\n")}` : "Фактов с цифрами нет.",
    input.avoid ? `Напиши другой вариант, не похожий на: «${input.avoid}».` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system, user };
}

// Words a post must never carry, whatever a model writes.
const FORBIDDEN =
  /секс|интим|минет|оральн|анал|эрот|порн|голая|голые|обнажен|обнажён|проститу|шлюх|досуг\s+для\s+взрослых|\bsex\b|\bnude\b|\bporn/i;

const clip = (s: unknown, n: number) =>
  typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n).trim() : "";

/** The post caption from the model's fields; null when unusable or unsafe. */
export function assembleCaption(
  fields: Record<string, unknown> | null,
  brand: string,
): string | null {
  if (!fields) return null;
  const headline = clip(fields.headline, 80);
  const body = clip(fields.body, 320);
  const cta = clip(fields.cta, 60);
  const bullets = (Array.isArray(fields.bullets) ? fields.bullets : [])
    .map((b) => clip(b, 70))
    .filter(Boolean)
    .slice(0, 3);
  if (!headline || !body) return null;
  const all = [headline, body, cta, ...bullets].join(" ");
  if (FORBIDDEN.test(all)) return null;
  // No links or handles slip in through the model.
  if (/https?:\/\/|t\.me\/|@[A-Za-z0-9_]{4,}/i.test(all)) return null;
  const parts = [
    `<b>${escapeHtml(headline)}</b>`,
    escapeHtml(body),
    bullets.length
      ? bullets.map((b) => `✓ ${escapeHtml(b.replace(/^[✓•\-–—\s]+/, ""))}`).join("\n")
      : "",
    cta ? `${escapeHtml(cta.replace(/[👇\s]+$/u, ""))} 👇` : "",
    `<i>${escapeHtml(brand)} · 18+</i>`,
  ].filter(Boolean);
  const caption = parts.join("\n\n");
  return caption.length <= 1024 ? caption : null;
}

export type AiPostResult =
  | { ok: true; post: ChannelPost; base: string; provider: string; model: string; headline: string }
  | { ok: false; message: string };

export const AI_POST_KEY = "aipost";

export function failureText(a: Extract<AiAnswer, { ok: false }>): string {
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
      return `Ключ модели не принят: проверьте его в переменных Railway.${a.detail ? `\n<i>${escapeHtml(a.detail)}</i>` : ""}`;
    case "model":
      return (
        "Модель недоступна: такого названия у провайдера нет или оно снято с обслуживания. " +
        "Проверьте названия моделей в «🤖 ИИ-сотрудник → ✍️ Имя, правила, лимит, модели» " +
        "(«-» вернёт значения по умолчанию)." +
        (a.detail ? `\n<i>${escapeHtml(a.detail)}</i>` : "")
      );
    case "refused":
      return "Модель отказалась писать такой пост. Попробуйте другую рубрику или тему.";
    default:
      return `Бесплатные модели сейчас заняты, попробуйте через минуту.${a.detail ? `\n<i>${escapeHtml(a.detail)}</i>` : ""}`;
  }
}

/** Write one post for a rubric. Facts are read from the catalogue. */
export async function generateAiPost(input: {
  rubricId: string;
  topic?: string;
  avoid?: string;
  /** Injected in tests. */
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
  if (settings.modes.content === "off")
    return { ok: false, message: "Роль «📣 Контент» выключена в «🤖 ИИ-сотрудник»." };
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
  // Two tries: a free model sometimes answers in prose or trips the word filter.
  for (let i = 0; i < 2; i++) {
    const a = await ask(
      { task: "post", system: prompt.system, user: prompt.user, json: true, background: true },
      { settings },
    );
    if (!a.ok) return { ok: false, message: failureText(a) };
    const caption = assembleCaption(a.json, brand);
    if (caption)
      return {
        ok: true,
        base: base.key,
        provider: a.provider,
        model: a.model,
        headline: clip(a.json?.headline, 80),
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
