// Quick search across the whole app (⌘K / Ctrl+K, or "/"): profiles by name,
// cities and pages, in the site language. Pure: the component feeds it the
// already access-checked catalogue.

import { CITIES, cityName } from "./cities";
import { profileMatchesCity } from "./profile-locations";
import { matchesSearch, normalizeSearch, type ProfileRow } from "./profiles";

export type PaletteItem =
  | { kind: "profile"; key: string; label: string; sub: string; id: string }
  | { kind: "city"; key: string; label: string; sub: string; slug: string }
  | { kind: "page"; key: string; label: string; sub: string; to: string };

/** Other components open the palette with `openCommandPalette()`. */
export const PALETTE_OPEN_EVENT = "vh:command-palette";
export const openCommandPalette = () => window.dispatchEvent(new Event(PALETTE_OPEN_EVENT));

type L = { ru: string; en: string; ar: string };

export const PALETTE_PAGES: { to: string; label: L; words?: string }[] = [
  {
    to: "/profiles",
    label: { ru: "Каталог", en: "Catalogue", ar: "الكتالوج" },
    words: "catalog анкеты",
  },
  {
    to: "/match",
    label: { ru: "Подбор за 30 секунд", en: "Match in 30 seconds", ar: "اختيار في 30 ثانية" },
    words: "quiz подобрать",
  },
  { to: "/cities", label: { ru: "Города", en: "Cities", ar: "المدن" } },
  {
    to: "/services",
    label: { ru: "Услуги", en: "Services", ar: "الخدمات" },
    words: "formats форматы",
  },
  {
    to: "/contact",
    label: { ru: "Частный запрос", en: "Private inquiry", ar: "طلب خاص" },
    words: "request заявка консьерж concierge",
  },
  {
    to: "/compare",
    label: { ru: "Сравнение избранного", en: "Compare saved", ar: "قارن المحفوظات" },
    words: "favorites избранное",
  },
  {
    to: "/chats",
    label: { ru: "Мои чаты", en: "My chats", ar: "محادثاتي" },
    words: "messages сообщения",
  },
  {
    to: "/me",
    label: { ru: "Профиль", en: "Profile", ar: "الملف" },
    words: "account аккаунт приватность privacy",
  },
  {
    to: "/premium",
    label: { ru: "Закрытый каталог", en: "Private catalogue", ar: "الكتالوج الخاص" },
    words: "club клуб",
  },
  { to: "/privileges", label: { ru: "Привилегии", en: "Privileges", ar: "الامتيازات" } },
  {
    to: "/verify",
    label: { ru: "Проверить контакт", en: "Check a contact", ar: "تحقق من جهة اتصال" },
    words: "scam мошенники",
  },
  { to: "/faq", label: { ru: "Вопросы и ответы", en: "FAQ", ar: "الأسئلة الشائعة" } },
  { to: "/about", label: { ru: "О нас", en: "About", ar: "من نحن" } },
];

const SUB: Record<string, { profile: string; city: string; page: string }> = {
  ru: { profile: "Анкета", city: "Город", page: "Раздел" },
  en: { profile: "Profile", city: "City", page: "Page" },
  ar: { profile: "ملف", city: "مدينة", page: "قسم" },
};

const pick = (l: L, locale: string) => l[locale as keyof L] ?? l.en;

/** Results for a query, best kinds first; an empty query lists the main pages. */
export function paletteResults(
  query: string,
  profiles: ProfileRow[],
  locale: string,
  limit = 8,
  recentIds: readonly string[] = [],
): PaletteItem[] {
  const sub = SUB[locale] ?? SUB.en;
  const q = normalizeSearch(query);
  const has = (...texts: (string | undefined)[]) =>
    texts.some((t) => t && normalizeSearch(t).includes(q));

  const pages: PaletteItem[] = PALETTE_PAGES.filter(
    (p) => !q || has(p.label.ru, p.label.en, p.label.ar, p.words),
  ).map((p) => ({
    kind: "page",
    key: `page:${p.to}`,
    label: pick(p.label, locale),
    sub: sub.page,
    to: p.to,
  }));
  const toItem = (p: ProfileRow): PaletteItem => ({
    kind: "profile",
    key: `profile:${p.id}`,
    label: `${p.name}, ${p.age}`,
    sub: `${sub.profile} · ${cityName(p.citySlug, locale)}`,
    id: p.id,
  });
  if (!q) {
    // Empty query: the profiles opened last, then the main pages.
    const recent = recentIds
      .map((id) => profiles.find((p) => p.id === id && p.status !== "draft"))
      .filter((p): p is ProfileRow => !!p)
      .slice(0, 3)
      .map(toItem);
    return [...recent, ...pages].slice(0, limit);
  }

  const people: PaletteItem[] = profiles
    .filter((p) => p.status !== "draft" && matchesSearch(p, query))
    .map(toItem);
  // Only cities with a profile to show: an empty city page is a dead end. With
  // no profile at all (catalogue still loading or failed) every city stays.
  const listed = profiles.filter((p) => p.status !== "draft");
  const cities: PaletteItem[] = CITIES.filter(
    (c) =>
      has(c.ru, c.en, c.ar, c.slug) &&
      (listed.length === 0 || listed.some((p) => profileMatchesCity(p, c.slug))),
  ).map((c) => ({
    kind: "city",
    key: `city:${c.slug}`,
    label: cityName(c.slug, locale),
    sub: sub.city,
    slug: c.slug,
  }));
  return [...cities.slice(0, 3), ...people.slice(0, 5), ...pages].slice(0, limit);
}
