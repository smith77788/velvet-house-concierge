import { Api } from "grammy";
import { dbAvailable, getSettings, sql } from "./db";
import { adminIds } from "./telegram-auth";
import { MANUAL_PAYMENT_METHODS } from "@/lib/payment-methods";
import { cryptoPayEnabled } from "./crypto-pay";
import { getBotStatus } from "@/bot/status";

// Launch checklist: everything that must be in place before the first guest
// can find us, trust us, send a request and pay for access, in the order it
// matters, each with what to do in plain words. Shown to the owner in the
// admin panel and by /launch in the bot. Read-only.

export type LaunchLevel = "must" | "should";

export type LaunchItem = {
  id: string;
  ok: boolean;
  level: LaunchLevel;
  title: string;
  /** What is wrong and how to fix it; empty when ok. */
  fix: string;
};

export type LaunchFacts = {
  db: boolean;
  botPolling: boolean;
  webAppUrl: string;
  siteUrl: string;
  admins: number;
  published: number;
  publishedNoPhoto: number;
  /** Public profiles without an agency price guide ("from … for 2 hours"). */
  publishedNoPrice: number;
  cities: number;
  privateProfiles: number;
  contacts: number;
  infoChannel: boolean;
  manualMethods: number;
  cryptoAuto: boolean;
  inlineMode: boolean | null;
  leadsWaiting: number;
};

/** Profiles a catalogue needs so a first visitor doesn't leave from an empty page. */
export const MIN_PUBLISHED = 6;

export function evaluateLaunch(f: LaunchFacts): LaunchItem[] {
  const item = (
    id: string,
    ok: boolean,
    level: LaunchLevel,
    title: string,
    fix: string,
  ): LaunchItem => ({ id, ok, level, title, fix: ok ? "" : fix });
  const https = (u: string) => /^https:\/\//.test(u);
  return [
    item(
      "db",
      f.db,
      "must",
      "База данных подключена",
      "Без базы заявки, анкеты и оплаты не сохраняются. В Railway добавьте Postgres и переменную DATABASE_URL.",
    ),
    item(
      "bot",
      f.botPolling,
      "must",
      "Бот на связи",
      "Бот не принимает сообщения. Проверьте BOT_TOKEN в Railway и команду /status.",
    ),
    item(
      "admins",
      f.admins > 0,
      "must",
      "Назначен владелец",
      "Заявки некому получать. Впишите свой Telegram ID в ADMIN_IDS в Railway.",
    ),
    item(
      "webapp",
      https(f.webAppUrl),
      "must",
      "Приложение открывается из бота",
      "Укажите в Railway WEBAPP_URL с https://, иначе кнопка приложения в боте не работает.",
    ),
    item(
      "catalogue",
      f.published >= MIN_PUBLISHED,
      "must",
      `В каталоге минимум ${MIN_PUBLISHED} анкет`,
      `Сейчас опубликовано ${f.published}. Пустой каталог отпугивает: перешлите боту посты с анкетами из канала.`,
    ),
    item(
      "photos",
      f.publishedNoPhoto === 0,
      "must",
      "У всех анкет есть фото",
      `Анкет без фото: ${f.publishedNoPhoto}. Их почти не открывают: добавьте фото или скройте их.`,
    ),
    item(
      "contacts",
      f.contacts > 0,
      "must",
      "Указан контакт менеджера",
      "Клиент не видит, как связаться с живым человеком. В админке, вкладка «Настройки», впишите Telegram менеджера.",
    ),
    item(
      "private",
      f.privateProfiles > 0,
      "must",
      "В закрытом каталоге есть анкеты",
      "Доступ к закрытому каталогу продаётся, а смотреть там нечего. Переведите в него хотя бы несколько ТОП-анкет.",
    ),
    item(
      "prices",
      f.publishedNoPrice === 0,
      "should",
      "У анкет указан ориентир цены",
      `Анкет без цены «от»: ${f.publishedNoPrice}. Неизвестная цена — главная причина, по которой осторожный клиент уходит молча. В админке откройте анкету и заполните «Ориентир цены».`,
    ),
    item(
      "pay",
      f.manualMethods > 0 || f.cryptoAuto,
      "should",
      "Оплата не только звёздами",
      "У многих клиентов нет Telegram Stars. В «Настройках» впишите реквизиты для рублей или USDT, или ключ NOWPayments.",
    ),
    item(
      "site",
      https(f.siteUrl),
      "should",
      "Задан адрес сайта",
      "Поисковики видят неточные ссылки. Укажите в Railway SITE_URL, например https://trumpcurves.com.",
    ),
    item(
      "cities",
      f.cities >= 2,
      "should",
      "Анкеты минимум в двух городах",
      `Сейчас городов с анкетами: ${f.cities}. Каждый новый город даёт отдельную страницу в поиске.`,
    ),
    item(
      "channel",
      f.infoChannel,
      "should",
      "Новые анкеты публикуются в канал",
      "Канал приводит подписчиков в бота. В «Настройках» укажите инфо-канал и добавьте туда бота админом.",
    ),
    item(
      "inline",
      f.inlineMode !== false,
      "should",
      "Приглашения из любого чата включены",
      "В @BotFather отправьте /setinline, выберите бота и введите подсказку «Пригласить друга». Запрос геопозиции (/setinlinegeo) не включайте: он пугает клиентов.",
    ),
    item(
      "leads",
      f.leadsWaiting === 0,
      "must",
      "Все заявки взяты в работу",
      `Заявок без ответа больше часа: ${f.leadsWaiting}. Каждая такая заявка уходит к конкурентам.`,
    ),
  ];
}

let inlineCache: { at: number; value: boolean | null } | null = null;

/** Whether inline mode is on for the bot (from getMe), cached; null when unknown. */
async function inlineModeOn(): Promise<boolean | null> {
  if (inlineCache && Date.now() - inlineCache.at < 10 * 60_000) return inlineCache.value;
  const token = process.env.BOT_TOKEN?.trim();
  let value: boolean | null = null;
  if (token) {
    try {
      const me = await new Api(token).getMe();
      value = !!me.supports_inline_queries;
    } catch {
      value = null;
    }
  }
  inlineCache = { at: Date.now(), value };
  return value;
}

export async function gatherLaunchFacts(): Promise<LaunchFacts> {
  const db = dbAvailable();
  const settings = db
    ? await getSettings().catch(() => ({}) as Record<string, string>)
    : ({} as Record<string, string>);
  const filled = (k: string) => {
    const v = settings[k]?.trim() ?? "";
    return v !== "" && v !== "-";
  };
  const facts: LaunchFacts = {
    db,
    botPolling: getBotStatus().polling,
    webAppUrl: process.env.WEBAPP_URL?.trim() ?? "",
    siteUrl: (process.env.SITE_URL || process.env.PUBLIC_URL || "").trim(),
    admins: adminIds().length,
    published: 0,
    publishedNoPhoto: 0,
    publishedNoPrice: 0,
    cities: 0,
    privateProfiles: 0,
    contacts: ["telegram", "whatsapp", "phone", "email"].filter(filled).length,
    infoChannel: filled("info_channel"),
    manualMethods: MANUAL_PAYMENT_METHODS.filter((m) => filled(`club_payment_${m}_details`)).length,
    cryptoAuto: cryptoPayEnabled(),
    inlineMode: await inlineModeOn(),
    leadsWaiting: 0,
  };
  if (!db) return facts;
  try {
    const [p] = await sql()<
      { published: number; no_photo: number; no_price: number; cities: number; private: number }[]
    >`
      SELECT
        COUNT(*) FILTER (WHERE NOT private)::int AS published,
        COUNT(*) FILTER (WHERE NOT private AND NOT EXISTS (
          SELECT 1 FROM photos ph WHERE ph.profile_id = profiles.id))::int AS no_photo,
        COUNT(*) FILTER (WHERE NOT private AND COALESCE(price_from, 0) <= 0)::int AS no_price,
        COUNT(DISTINCT city_slug) FILTER (WHERE NOT private AND city_slug <> '')::int AS cities,
        COUNT(*) FILTER (WHERE private)::int AS private
      FROM profiles WHERE status = 'published'`;
    facts.published = p?.published ?? 0;
    facts.publishedNoPhoto = p?.no_photo ?? 0;
    facts.publishedNoPrice = p?.no_price ?? 0;
    facts.cities = p?.cities ?? 0;
    facts.privateProfiles = p?.private ?? 0;
    const [l] = await sql()<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM leads
      WHERE status = 'new' AND created_at < now() - interval '1 hour'`;
    facts.leadsWaiting = l?.n ?? 0;
  } catch (e) {
    console.error("[launch] facts query failed:", e);
  }
  return facts;
}

export async function launchChecklist(): Promise<LaunchItem[]> {
  return evaluateLaunch(await gatherLaunchFacts());
}

/** The bot's /launch text: what's missing first, then a short "done" tally. */
export function launchText(items: LaunchItem[], esc: (s: string) => string): string {
  const todo = items.filter((i) => !i.ok);
  const done = items.length - todo.length;
  const lines = [`<b>🚀 Готовность к запуску: ${done} из ${items.length}</b>`, ""];
  if (!todo.length) {
    lines.push("Всё готово. Можно звать первых гостей.");
    return lines.join("\n");
  }
  const block = (level: LaunchLevel, head: string) => {
    const list = todo.filter((i) => i.level === level);
    if (!list.length) return;
    lines.push(`<b>${head}</b>`);
    for (const i of list) lines.push(`✗ <b>${esc(i.title)}</b>\n${esc(i.fix)}`, "");
  };
  block("must", "Без этого клиенты уходят:");
  block("should", "Желательно:");
  return lines.join("\n").trim();
}
