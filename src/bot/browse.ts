import { InlineKeyboard, type Bot, type Context } from "grammy";
import { CITIES, cityName } from "@/lib/cities";
import { priceGuideLabel, priceGuideOf } from "@/lib/price-guide";
import { isTopNow } from "@/lib/profile-top";
import { dbAvailable, listPhotosFor, listProfiles, type DBProfile } from "@/server/db";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { recordBotError } from "./status";

// Profiles right in the chat: a guest picks a city and leafs through photo
// cards with ◀ ▶ without opening the app. One card message is edited in place.
// Only the public catalogue (published, not private) with a cover photo; the
// closed catalogue never leaves the app. Photos are sent with protect_content,
// so they can't be forwarded or saved from the chat.
//
// Callback data: "gb:home" (city picker), "gb:<city|all>:<index>[:n]"
// (":n" sends a new card instead of editing the current one).

type Lang = "ru" | "en" | "ar";
const ALL = "all";

const T = {
  ru: {
    pick: "<b>Анкеты прямо в чате</b>\nВыберите город: покажем анкеты с фото, листайте кнопками ◀ ▶.",
    all: "Все города",
    open: "✦ Открыть анкету",
    ask: "Узнать стоимость",
    other: "🏙 Другой город",
    top: "ТОП",
    empty: "Пока нет анкет с фото. Загляните позже или откройте каталог в приложении.",
    gone: "Анкет в этом городе сейчас нет. Выберите другой город.",
    unavailable: "Раздел временно недоступен. Попробуйте позже.",
    avail: { available: "Свободна", limited: "По записи", unavailable: "Занята" },
  },
  en: {
    pick: "<b>Profiles right in the chat</b>\nChoose a city: we'll show profiles with photos, leaf through them with ◀ ▶.",
    all: "All cities",
    open: "✦ Open the profile",
    ask: "Ask for rates",
    other: "🏙 Another city",
    top: "TOP",
    empty: "No profiles with photos yet. Come back later or open the catalogue in the app.",
    gone: "No profiles in this city right now. Choose another city.",
    unavailable: "This section is temporarily unavailable. Please try later.",
    avail: { available: "Available", limited: "By appointment", unavailable: "Busy" },
  },
  ar: {
    pick: "<b>الملفات هنا في المحادثة</b>\nاختر مدينة: سنعرض الملفات مع الصور، وتصفّحها بالأزرار ◀ ▶.",
    all: "كل المدن",
    open: "✦ افتح الملف",
    ask: "الاستفسار عن الأسعار",
    other: "🏙 مدينة أخرى",
    top: "مميّزة",
    empty: "لا توجد ملفات بصور بعد. عُد لاحقًا أو افتح الكتالوج في التطبيق.",
    gone: "لا توجد ملفات في هذه المدينة الآن. اختر مدينة أخرى.",
    unavailable: "هذا القسم غير متاح مؤقتًا. حاول لاحقًا.",
    avail: { available: "متاحة", limited: "بموعد مسبق", unavailable: "مشغولة" },
  },
} satisfies Record<Lang, Record<string, unknown>>;

export type BrowseCard = { profile: DBProfile; cover: string };

/** Every city a profile works in (primary first). */
export function citiesOf(p: Pick<DBProfile, "city_slug" | "locations">): string[] {
  const listed = p.locations?.map((l) => l.city_slug).filter(Boolean) ?? [];
  return [...new Set(listed.length ? listed : [p.city_slug].filter(Boolean))];
}

/** Published public profiles that have a cover photo, in catalogue order. */
export function buildDeck(
  profiles: DBProfile[],
  photos: { profile_id: string; file_name: string; sort_order: number }[],
): BrowseCard[] {
  const cover = new Map<string, { file: string; order: number }>();
  for (const ph of photos) {
    const cur = cover.get(ph.profile_id);
    if (!cur || ph.sort_order < cur.order)
      cover.set(ph.profile_id, { file: ph.file_name, order: ph.sort_order });
  }
  return profiles
    .filter((p) => p.status === "published" && !p.private && cover.has(p.id))
    .map((profile) => ({ profile, cover: cover.get(profile.id)!.file }));
}

export function cardsIn(deck: BrowseCard[], city: string): BrowseCard[] {
  return city === ALL ? deck : deck.filter((c) => citiesOf(c.profile).includes(city));
}

/** Cities with at least one card, busiest first, ties in the site's order. */
export function cityCounts(deck: BrowseCard[]): { slug: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const c of deck)
    for (const s of citiesOf(c.profile)) counts.set(s, (counts.get(s) ?? 0) + 1);
  const order = (s: string) => {
    const i = CITIES.findIndex((c) => c.slug === s);
    return i < 0 ? 999 : i;
  };
  return [...counts]
    .map(([slug, count]) => ({ slug, count }))
    .sort((a, b) => b.count - a.count || order(a.slug) - order(b.slug));
}

/** A photo URL Telegram can fetch: stored https links as they are, uploads via the app. */
export function photoUrl(file: string, app: string): string | null {
  if (/^https:\/\//i.test(file)) return file;
  if (!app) return null;
  return `${app}/uploads/${encodeURIComponent(file)}?w=960`;
}

export function cardCaption(c: BrowseCard, lang: Lang, i: number, total: number): string {
  const t = T[lang];
  const p = c.profile;
  const where = citiesOf(p)
    .map((s) => cityName(s, lang))
    .join(", ");
  const price = priceGuideOf(p.price_from, p.price_currency, p.price_unit);
  const intro = lang === "ru" ? p.short_intro.trim() : "";
  return [
    `<b>${esc(p.name)}</b>, ${p.age} · ${esc(where)}${isTopNow(p) ? ` · ✦ ${t.top}` : ""}`,
    ...(intro ? [`<i>${esc(intro.length > 280 ? `${intro.slice(0, 277)}…` : intro)}</i>`] : []),
    "",
    [t.avail[p.availability] ?? "", price ? priceGuideLabel(price, lang) : ""]
      .filter(Boolean)
      .join(" · "),
    `${i + 1} / ${total}`,
  ]
    .filter((line, n, all) => line || (n > 0 && all[n - 1]))
    .join("\n");
}

export function cardKeyboard(
  lang: Lang,
  app: string,
  city: string,
  i: number,
  total: number,
  profileId: string,
): InlineKeyboard {
  const t = T[lang];
  const kb = new InlineKeyboard();
  if (total > 1) {
    const prev = (i - 1 + total) % total;
    const next = (i + 1) % total;
    kb.text("◀", `gb:${city}:${prev}`)
      .text(`${i + 1} / ${total}`, `gb:${city}:${i}`)
      .text("▶", `gb:${city}:${next}`)
      .row();
  }
  if (app) {
    kb.webApp(t.open, `${app}/profiles/${profileId}`)
      .webApp(t.ask, `${app}/book/${profileId}`)
      .row();
  }
  return kb.text(t.other, "gb:home");
}

export function cityKeyboard(lang: Lang, counts: { slug: string; count: number }[], total: number) {
  const kb = new InlineKeyboard();
  counts.forEach((c, n) => {
    kb.text(`${cityName(c.slug, lang)} · ${c.count}`, `gb:${c.slug}:0:n`);
    if (n % 2 === 1) kb.row();
  });
  if (counts.length % 2 === 1) kb.row();
  if (counts.length > 1) kb.text(`${T[lang].all} · ${total}`, `gb:${ALL}:0:n`);
  return kb;
}

// A short cache: a guest leafing through cards shouldn't hit the DB each tap.
let cache: { at: number; deck: BrowseCard[] } | null = null;
const CACHE_MS = 60_000;

async function loadDeck(): Promise<BrowseCard[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.deck;
  const profiles = await listProfiles({ onlyPublished: true });
  const photos = profiles.length ? await listPhotosFor(profiles.map((p) => p.id)) : [];
  const deck = buildDeck(profiles, photos);
  cache = { at: Date.now(), deck };
  return deck;
}

/** Test hook: forget the cached deck. */
export function resetBrowseCache(): void {
  cache = null;
}

const appOf = (webAppUrl: string) => (webAppUrl.startsWith("https://") ? webAppUrl : "");

/** The city picker (/browse, the guest menu). */
export async function sendBrowseCities(ctx: Context, webAppUrl: string): Promise<void> {
  const lang = guestLocale(ctx.from?.language_code);
  if (!dbAvailable() || !appOf(webAppUrl)) {
    await ctx.reply(T[lang].unavailable);
    return;
  }
  const deck = await loadDeck();
  if (!deck.length) {
    await ctx.reply(T[lang].empty);
    return;
  }
  await ctx.reply(T[lang].pick, {
    parse_mode: "HTML",
    reply_markup: cityKeyboard(lang, cityCounts(deck), deck.length),
  });
}

async function showCard(
  ctx: Context,
  webAppUrl: string,
  city: string,
  index: number,
  fresh: boolean,
): Promise<void> {
  const lang = guestLocale(ctx.from?.language_code);
  const app = appOf(webAppUrl);
  const cards = cardsIn(await loadDeck(), city);
  if (!cards.length || !app) {
    await ctx.reply(app ? T[lang].gone : T[lang].unavailable);
    return;
  }
  const i = Math.min(Math.max(index, 0), cards.length - 1);
  const card = cards[i];
  const url = photoUrl(card.cover, app);
  if (!url) {
    await ctx.reply(T[lang].unavailable);
    return;
  }
  const caption = cardCaption(card, lang, i, cards.length);
  const reply_markup = cardKeyboard(lang, app, city, i, cards.length, card.profile.id);
  if (!fresh) {
    try {
      await ctx.editMessageMedia(
        { type: "photo", media: url, caption, parse_mode: "HTML" },
        {
          reply_markup,
        },
      );
      return;
    } catch (e) {
      // Tapping the counter re-sends the same card: nothing to change.
      if (String((e as Error).message).includes("not modified")) return;
    }
  }
  await ctx.replyWithPhoto(url, {
    caption,
    parse_mode: "HTML",
    reply_markup,
    protect_content: true,
  });
}

export function registerBrowse(bot: Bot, opts: { webAppUrl: string }): void {
  bot.command("browse", (ctx) => sendBrowseCities(ctx, opts.webAppUrl));

  bot.callbackQuery("gb:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendBrowseCities(ctx, opts.webAppUrl);
  });

  bot.callbackQuery(/^gb:([a-z][a-z-]{0,40}):(\d{1,4})(:n)?$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const [, city, index, fresh] = ctx.match;
    try {
      await showCard(ctx, opts.webAppUrl, city, Number(index), !!fresh);
    } catch (e) {
      console.error("[browse] card failed:", e);
      recordBotError(e);
      await ctx.reply(T[guestLocale(ctx.from.language_code)].unavailable).catch(() => undefined);
    }
  });
}
