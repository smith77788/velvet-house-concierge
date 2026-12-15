import { InlineKeyboard, type Bot, type Context } from "grammy";
import { CITIES, cityName } from "@/lib/cities";
import { priceGuideLabel, priceGuideOf } from "@/lib/price-guide";
import { isTopNow } from "@/lib/profile-top";
import { hasPublicUpdateDate } from "@/lib/freshness";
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
    fFree: "Свободные",
    fTop: "Топ",
    fNew: "Новые",
    noMatch: "С этими фильтрами сейчас никого.",
    reset: "↺ Сбросить фильтры",
    photoOf: (i: number, n: number) => `📷 ${i} / ${n}`,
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
    fFree: "Available",
    fTop: "Top",
    fNew: "New",
    noMatch: "Nobody matches these filters right now.",
    reset: "↺ Reset filters",
    photoOf: (i: number, n: number) => `📷 ${i} / ${n}`,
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
    fFree: "المتاحات",
    fTop: "مميّزة",
    fNew: "جديدة",
    noMatch: "لا أحد مطابق لهذه المرشّحات الآن.",
    reset: "↺ إعادة ضبط",
    photoOf: (i: number, n: number) => `📷 ${i} / ${n}`,
  },
} satisfies Record<Lang, Record<string, unknown>>;

export type BrowseCard = {
  profile: DBProfile;
  cover: string;
  /** All public photos, in album order (photos[0] === cover), capped for chat. */
  photos: string[];
  /** The guest can write to the model in the anonymous bot chat. */
  chat?: boolean;
  /** Live proofs (кружки with a guest's code word) delivered in the last 30 days. */
  proofs?: number;
};

/** Filters a guest can toggle on a card, encoded compactly in the callback. */
export type BrowseFilter = { free?: boolean; top?: boolean; recent?: boolean };

/** Profiles added within this window count as "new". */
const RECENT_DAYS = 30;
const isRecent = (p: DBProfile, now = Date.now()) =>
  Date.parse(p.created_at) >= now - RECENT_DAYS * 86_400_000;

/** At most this many photos per model in the chat album (the rest live in the app). */
const ALBUM_MAX = 12;

/** Every city a profile works in (primary first). */
export function citiesOf(p: Pick<DBProfile, "city_slug" | "locations">): string[] {
  const listed = p.locations?.map((l) => l.city_slug).filter(Boolean) ?? [];
  return [...new Set(listed.length ? listed : [p.city_slug].filter(Boolean))];
}

/** Published public profiles that have at least one photo, in catalogue order. */
export function buildDeck(
  profiles: DBProfile[],
  photos: { profile_id: string; file_name: string; sort_order: number }[],
): BrowseCard[] {
  const byProfile = new Map<string, { file: string; order: number }[]>();
  for (const ph of photos) {
    const arr = byProfile.get(ph.profile_id) ?? [];
    arr.push({ file: ph.file_name, order: ph.sort_order });
    byProfile.set(ph.profile_id, arr);
  }
  return profiles
    .filter((p) => p.status === "published" && !p.private && byProfile.has(p.id))
    .map((profile) => {
      const files = byProfile
        .get(profile.id)!
        .sort((a, b) => a.order - b.order)
        .map((x) => x.file)
        .slice(0, ALBUM_MAX);
      return { profile, cover: files[0], photos: files };
    });
}

export function cardsIn(deck: BrowseCard[], city: string, f: BrowseFilter = {}): BrowseCard[] {
  const now = Date.now();
  return deck.filter(
    (c) =>
      (city === ALL || citiesOf(c.profile).includes(city)) &&
      (!f.free || c.profile.availability === "available") &&
      (!f.top || isTopNow(c.profile, now) || c.profile.featured) &&
      (!f.recent || isRecent(c.profile, now)),
  );
}

/** Compact callback state for one browsed card: city, card index, photo index, filters. */
export function browseCb(
  city: string,
  i: number,
  p: number,
  f: BrowseFilter,
  sendNew = false,
): string {
  const flags = `${f.free ? "f" : ""}${f.top ? "t" : ""}${f.recent ? "r" : ""}${sendNew ? "n" : ""}`;
  return `gb:${city}:${i}:${p}${flags ? `:${flags}` : ""}`;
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
  p: number,
  card: Pick<BrowseCard, "chat" | "photos"> & { profile: Pick<DBProfile, "id"> },
  f: BrowseFilter = {},
): InlineKeyboard {
  const t = T[lang];
  const id = card.profile.id;
  const kb = new InlineKeyboard();
  // Photo album: flip through all of the model's photos right in the card.
  const n = card.photos.length;
  if (n > 1) {
    kb.text("‹", browseCb(city, i, (p - 1 + n) % n, f))
      .text(t.photoOf(p + 1, n), browseCb(city, i, p, f))
      .text("›", browseCb(city, i, (p + 1) % n, f))
      .row();
  }
  // Card navigation: previous / next model in the filtered list.
  if (total > 1) {
    kb.text("◀", browseCb(city, (i - 1 + total) % total, 0, f))
      .text(`${i + 1} / ${total}`, browseCb(city, i, p, f))
      .text("▶", browseCb(city, (i + 1) % total, 0, f))
      .row();
  }
  if (app) {
    kb.webApp(t.open, `${app}/profiles/${id}`).webApp(t.ask, `${app}/book/${id}`).row();
  }
  if (card.chat) kb.text(t.chat, `gc:${id}`).row();
  // Filters: toggling resets to the first card/photo of the new list.
  const tag = (on: boolean | undefined, label: string) => `${on ? "✅ " : ""}${label}`;
  kb.text(tag(f.free, `🟢 ${t.fFree}`), browseCb(city, 0, 0, { ...f, free: !f.free }))
    .text(tag(f.top, `✦ ${t.fTop}`), browseCb(city, 0, 0, { ...f, top: !f.top }))
    .row();
  kb.text(tag(f.recent, `🆕 ${t.fNew}`), browseCb(city, 0, 0, { ...f, recent: !f.recent }))
    .text(t.other, "gb:home")
    .row();
  return kb;
}

export function cityKeyboard(lang: Lang, counts: { slug: string; count: number }[], total: number) {
  const kb = new InlineKeyboard();
  counts.forEach((c, n) => {
    kb.text(`${cityName(c.slug, lang)} · ${c.count}`, browseCb(c.slug, 0, 0, {}, true));
    if (n % 2 === 1) kb.row();
  });
  if (counts.length % 2 === 1) kb.row();
  if (counts.length > 1) kb.text(`${T[lang].all} · ${total}`, browseCb(ALL, 0, 0, {}, true));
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

/**
 * Whether a profile deep link may still open a profile-specific app URL.
 *
 * `sendProfileCard` deliberately returns false for photo-less profiles too,
 * because those can still be useful in the Mini App. Callers therefore need
 * a separate freshness/publication check before falling back to a profile URL
 * after an old shared card or channel link.
 */
export async function publicProfileAvailable(profileId: string): Promise<boolean> {
  if (!dbAvailable()) return false;
  const profiles = await listProfiles({ onlyPublished: true });
  const profile = profiles.find((p) => p.id === profileId);
  return (
    !!profile &&
    profile.status === "published" &&
    !profile.private &&
    hasPublicUpdateDate(profile.updated_at)
  );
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
  // A shared link opens the full in-chat browser: album, neighbours, filters.
  const kb = cardKeyboard(lang, app, city, at, inCity.length, 0, card, {});
  await ctx.replyWithPhoto(url, {
    caption: cardCaption(card, lang, at, inCity.length, intro),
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
  await showCard(ctx, webAppUrl, city, 0, 0, {}, true);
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

const hasFilter = (f: BrowseFilter) => !!(f.free || f.top || f.recent);

async function showCard(
  ctx: Context,
  webAppUrl: string,
  city: string,
  index: number,
  photo: number,
  f: BrowseFilter,
  sendNew: boolean,
): Promise<void> {
  const lang = guestLocale(ctx.from?.language_code);
  const app = appOf(webAppUrl);
  const deck = await loadDeck();
  const cards = cardsIn(deck, city, f);
  // Filters emptied the list: offer to drop them instead of a dead end.
  if (!cards.length && hasFilter(f) && cardsIn(deck, city).length) {
    await ctx.reply(T[lang].noMatch, {
      reply_markup: new InlineKeyboard()
        .text(T[lang].reset, browseCb(city, 0, 0, {}, true))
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
  const p = Math.min(Math.max(photo, 0), card.photos.length - 1);
  const url = photoUrl(card.photos[p] ?? card.cover, app);
  if (!url) {
    await ctx.reply(T[lang].unavailable);
    return;
  }
  const caption = cardCaption(card, lang, i, cards.length);
  const reply_markup = cardKeyboard(lang, app, city, i, cards.length, p, card, f);
  if (!sendNew) {
    try {
      await ctx.editMessageMedia(
        { type: "photo", media: url, caption, parse_mode: "HTML" },
        { reply_markup },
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

  // gb:<city>:<i>[:<photo>][:<flags>] — flags ⊂ { f=free, t=top, r=new, n=send-new }.
  // Photo and flags are optional, so cards shared before this change still work.
  bot.callbackQuery(
    /^gb:([a-z][a-z-]{0,40}):(\d{1,4})(?::(\d{1,3}))?(?::([ftrn]*))?$/,
    async (ctx) => {
      await ctx.answerCallbackQuery();
      const [, city, index, photo, flags = ""] = ctx.match;
      const f: BrowseFilter = {
        free: flags.includes("f"),
        top: flags.includes("t"),
        recent: flags.includes("r"),
      };
      try {
        await showCard(
          ctx,
          opts.webAppUrl,
          city,
          Number(index),
          Number(photo ?? 0),
          f,
          flags.includes("n"),
        );
      } catch (e) {
        console.error("[browse] card failed:", e);
        recordBotError(e);
        await ctx.reply(T[guestLocale(ctx.from.language_code)].unavailable).catch(() => undefined);
      }
    },
  );
}
