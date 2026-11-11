import { InlineKeyboard, type Bot, type Context } from "grammy";
import { CITIES, cityName } from "@/lib/cities";
import { priceGuideLabel, priceGuideOf } from "@/lib/price-guide";
import { isTopNow } from "@/lib/profile-top";
import { dbAvailable, listPhotosFor, listProfiles, type DBProfile } from "@/server/db";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { listChatFlags } from "@/server/model-chat";
import { openFromProfile } from "./model-chat";
import { recordBotError } from "./status";
import { deliveredCounts } from "@/server/live-proof";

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
    chat: "💬 Написать модели",
    proof: "🎥 Живое доказательство",
    proofs: (n: number) =>
      `🎥 Подтвердила себя вживую: ${n} ${n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "раза" : "раз"} за месяц`,
    more: (city: string) => `📸 Другие анкеты · ${city}`,
    onlyFree: "🟢 Только свободные",
    showAll: "Показать всех",
    noneFree: "Свободных сейчас нет. Покажем всех?",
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
    chat: "💬 Message the model",
    proof: "🎥 Live proof",
    proofs: (n: number) =>
      `🎥 Proved she is real on video: ${n} ${n === 1 ? "time" : "times"} this month`,
    more: (city: string) => `📸 More profiles · ${city}`,
    onlyFree: "🟢 Available only",
    showAll: "Show everyone",
    noneFree: "Nobody is available right now. Show everyone?",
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
    chat: "💬 راسل العارضة",
    proof: "🎥 دليل حيّ",
    proofs: (n: number) => `🎥 أثبتت أنها حقيقية بالفيديو: ${n} مرة هذا الشهر`,
    more: (city: string) => `📸 ملفات أخرى · ${city}`,
    onlyFree: "🟢 المتاحات فقط",
    showAll: "عرض الجميع",
    noneFree: "لا توجد متاحات الآن. هل نعرض الجميع؟",
    top: "مميّزة",
    empty: "لا توجد ملفات بصور بعد. عُد لاحقًا أو افتح الكتالوج في التطبيق.",
    gone: "لا توجد ملفات في هذه المدينة الآن. اختر مدينة أخرى.",
    unavailable: "هذا القسم غير متاح مؤقتًا. حاول لاحقًا.",
    avail: { available: "متاحة", limited: "بموعد مسبق", unavailable: "مشغولة" },
  },
} satisfies Record<Lang, Record<string, unknown>>;

export type BrowseCard = {
  profile: DBProfile;
  cover: string;
  /** The guest can write to the model in the anonymous bot chat. */
  chat?: boolean;
  /** Live proofs (кружки with a guest's code word) delivered in the last 30 days. */
  proofs?: number;
};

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

export function cardsIn(deck: BrowseCard[], city: string, freeOnly = false): BrowseCard[] {
  return deck.filter(
    (c) =>
      (city === ALL || citiesOf(c.profile).includes(city)) &&
      (!freeOnly || c.profile.availability === "available"),
  );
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

/** `total` 0 leaves out the "2 / 14" position (a single shared card); `intro` goes on top. */
export function cardCaption(
  c: BrowseCard,
  lang: Lang,
  i: number,
  total: number,
  intro = "",
): string {
  const t = T[lang];
  const p = c.profile;
  const where = citiesOf(p)
    .map((s) => cityName(s, lang))
    .join(", ");
  const price = priceGuideOf(p.price_from, p.price_currency, p.price_unit);
  const about = lang === "ru" ? p.short_intro.trim() : "";
  return [
    ...(intro ? [`<i>${esc(intro)}</i>`, ""] : []),
    `<b>${esc(p.name)}</b>, ${p.age} · ${esc(where)}${isTopNow(p) ? ` · ✦ ${t.top}` : ""}`,
    ...(about ? [`<i>${esc(about.length > 280 ? `${about.slice(0, 277)}…` : about)}</i>`] : []),
    ...(c.proofs ? [t.proofs(c.proofs)] : []),
    "",
    [t.avail[p.availability] ?? "", price ? priceGuideLabel(price, lang) : ""]
      .filter(Boolean)
      .join(" · "),
    total ? `${i + 1} / ${total}` : "",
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
  card: Pick<BrowseCard, "chat"> & { profile: Pick<DBProfile, "id"> },
  freeOnly = false,
): InlineKeyboard {
  const t = T[lang];
  const f = freeOnly ? ":f" : "";
  const profileId = card.profile.id;
  const kb = new InlineKeyboard();
  if (total > 1) {
    const prev = (i - 1 + total) % total;
    const next = (i + 1) % total;
    kb.text("◀", `gb:${city}:${prev}${f}`)
      .text(`${i + 1} / ${total}`, `gb:${city}:${i}${f}`)
      .text("▶", `gb:${city}:${next}${f}`)
      .row();
  }
  if (app) {
    kb.webApp(t.open, `${app}/profiles/${profileId}`)
      .webApp(t.ask, `${app}/book/${profileId}`)
      .row();
  }
  if (card.chat) kb.text(t.chat, `gc:${profileId}`).text(t.proof, `lp:ask:${profileId}`).row();
  return kb
    .text(freeOnly ? t.showAll : t.onlyFree, freeOnly ? `gb:${city}:0` : `gb:${city}:0:f`)
    .text(t.other, "gb:home");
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

export async function loadDeck(): Promise<BrowseCard[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.deck;
  const profiles = await listProfiles({ onlyPublished: true });
  const photos = profiles.length ? await listPhotosFor(profiles.map((p) => p.id)) : [];
  const deck = buildDeck(profiles, photos);
  const flags = await listChatFlags(deck.map((c) => c.profile.id)).catch(() => null);
  const proofs = await deliveredCounts(deck.map((c) => c.profile.id)).catch(() => null);
  for (const c of deck) {
    c.chat = !!flags?.get(c.profile.id)?.chat;
    c.proofs = proofs?.get(c.profile.id) ?? 0;
  }
  cache = { at: Date.now(), deck };
  return deck;
}

/** Test hook: forget the cached deck. */
export function resetBrowseCache(): void {
  cache = null;
}

const appOf = (webAppUrl: string) => (webAppUrl.startsWith("https://") ? webAppUrl : "");

/**
 * One profile as a photo card: a shared profile link (?start=p_<id>) or a
 * channel post (?start=c_<id>). From it the guest can leaf through the city's
 * other profiles. False when there is no public card to show (closed, no
 * photo, unknown): the caller falls back to its plain message.
 */
export async function sendProfileCard(
  ctx: Context,
  webAppUrl: string,
  profileId: string,
  intro = "",
): Promise<boolean> {
  const app = appOf(webAppUrl);
  if (!dbAvailable() || !app) return false;
  const lang = guestLocale(ctx.from?.language_code);
  const deck = await loadDeck();
  const card = deck.find((c) => c.profile.id === profileId);
  const url = card && photoUrl(card.cover, app);
  if (!card || !url) return false;
  const city = citiesOf(card.profile)[0] ?? ALL;
  const inCity = cardsIn(deck, city);
  const at = Math.max(0, inCity.indexOf(card));
  const kb = new InlineKeyboard()
    .webApp(T[lang].open, `${app}/profiles/${profileId}`)
    .webApp(T[lang].ask, `${app}/book/${profileId}`)
    .row();
  if (card.chat)
    kb.text(T[lang].chat, `gc:${profileId}`).text(T[lang].proof, `lp:ask:${profileId}`).row();
  if (inCity.length > 1) kb.text(T[lang].more(cityName(city, lang)), `gb:${city}:${at}:n`);
  await ctx.replyWithPhoto(url, {
    caption: cardCaption(card, lang, 0, 0, intro),
    parse_mode: "HTML",
    reply_markup: kb,
    protect_content: true,
  });
  return true;
}

/**
 * A city's cards from a link (?start=b_<city>, sent from an inline card).
 * An unknown or empty city falls back to the city picker.
 */
export async function sendCityDeck(ctx: Context, webAppUrl: string, city: string): Promise<void> {
  if (!dbAvailable() || !appOf(webAppUrl)) return sendBrowseCities(ctx, webAppUrl);
  const deck = await loadDeck();
  if (city !== ALL && !cardsIn(deck, city).length) return sendBrowseCities(ctx, webAppUrl);
  await showCard(ctx, webAppUrl, city, 0, true);
}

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
  freeOnly = false,
): Promise<void> {
  const lang = guestLocale(ctx.from?.language_code);
  const app = appOf(webAppUrl);
  const deck = await loadDeck();
  const cards = cardsIn(deck, city, freeOnly);
  if (freeOnly && !cards.length && cardsIn(deck, city).length) {
    await ctx.reply(T[lang].noneFree, {
      reply_markup: new InlineKeyboard()
        .text(T[lang].showAll, `gb:${city}:0:n`)
        .text(T[lang].other, "gb:home"),
    });
    return;
  }
  if (!cards.length || !app) {
    // An empty city (its last profile was just hidden) still leads somewhere.
    if (app && deck.length)
      await ctx.reply(T[lang].gone, {
        reply_markup: new InlineKeyboard().text(T[lang].other, "gb:home"),
      });
    else await ctx.reply(app ? T[lang].empty : T[lang].unavailable);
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
  const reply_markup = cardKeyboard(lang, app, city, i, cards.length, card, freeOnly);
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
  // "Message the model" on a card: the same anonymous chat as the profile's deep link.
  bot.callbackQuery(/^gc:([0-9a-f-]{36})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await openFromProfile(ctx, ctx.match[1]);
  });

  bot.command("browse", (ctx) => sendBrowseCities(ctx, opts.webAppUrl));

  bot.callbackQuery("gb:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendBrowseCities(ctx, opts.webAppUrl);
  });

  bot.callbackQuery(/^gb:([a-z][a-z-]{0,40}):(\d{1,4})(:f)?(:n)?$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const [, city, index, free, fresh] = ctx.match;
    try {
      await showCard(ctx, opts.webAppUrl, city, Number(index), !!fresh, !!free);
    } catch (e) {
      console.error("[browse] card failed:", e);
      recordBotError(e);
      await ctx.reply(T[guestLocale(ctx.from.language_code)].unavailable).catch(() => undefined);
    }
  });
}
