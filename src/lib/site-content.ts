import { ru, type DictKey } from "./locales/ru";
import { BRAND } from "./site";

// Owner-editable site content, stored in the `settings` table next to the
// contacts. The code keeps the defaults (locales/*.ts, BRAND); the admin (bot
// menu or Mini App) stores overrides:
//   brand_name, brand_tagline_ru, brand_tagline_en  — the brand
//   t:ru:<key>, t:en:<key>                           — any interface text
// An empty value means "use the default", so clearing a field restores it.

export type EditableLocale = "ru" | "en";
export const EDITABLE_LOCALES: EditableLocale[] = ["ru", "en"];

export const BRAND_KEYS = ["brand_name", "brand_tagline_ru", "brand_tagline_en"] as const;
export type BrandKey = (typeof BRAND_KEYS)[number];

export type SiteContent = {
  brand: { name: string; taglineRu: string; taglineEn: string };
  texts: Record<EditableLocale, Partial<Record<DictKey, string>>>;
};

export const DEFAULT_CONTENT: SiteContent = {
  brand: { name: BRAND.name, taglineRu: BRAND.taglineRu, taglineEn: BRAND.taglineEn },
  texts: { ru: {}, en: {} },
};

export const textSettingKey = (locale: EditableLocale, key: DictKey) => `t:${locale}:${key}`;

export const isDictKey = (k: string): k is DictKey => Object.prototype.hasOwnProperty.call(ru, k);

/** A settings key the admin may write: brand, a known text, nothing else. */
export function isContentSettingKey(k: string): boolean {
  if ((BRAND_KEYS as readonly string[]).includes(k)) return true;
  const m = k.match(/^t:(ru|en):(.+)$/);
  return !!m && isDictKey(m[2]);
}

/** Build the public content from the raw settings rows. */
export function contentFromSettings(s: Record<string, string>): SiteContent {
  const texts: SiteContent["texts"] = { ru: {}, en: {} };
  for (const [k, v] of Object.entries(s)) {
    const m = k.match(/^t:(ru|en):(.+)$/);
    if (m && v.trim() && isDictKey(m[2])) texts[m[1] as EditableLocale][m[2] as DictKey] = v;
  }
  return {
    brand: {
      name: s.brand_name?.trim() || BRAND.name,
      taglineRu: s.brand_tagline_ru?.trim() || BRAND.taglineRu,
      taglineEn: s.brand_tagline_en?.trim() || BRAND.taglineEn,
    },
    texts,
  };
}

/** Former working names that can still exist in owner-edited text overrides. */
const LEGACY_BRANDS = ["Velvet House", "RASPUTIN"] as const;

const DEFAULT_BRAND_RE = new RegExp(BRAND.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");

/** Replace current and former brand names inside editable interface text. */
export function applyBrand(text: string, brandName: string): string {
  const replacement = brandName.trim() || BRAND.name;
  let out = text;
  for (const legacy of LEGACY_BRANDS) out = out.split(legacy).join(replacement);
  // Case-insensitive: an owner override may spell the default brand "Trump Curves".
  return replacement === BRAND.name ? out : out.replace(DEFAULT_BRAND_RE, () => replacement);
}

// Sections for browsing texts in the admin (by key prefix).
export const TEXT_SECTIONS: { id: string; label: string }[] = [
  { id: "home", label: "Главная" },
  { id: "catalog", label: "Каталог" },
  { id: "profile", label: "Анкета" },
  { id: "cities", label: "Города" },
  { id: "services", label: "Услуги" },
  { id: "about", label: "О компании" },
  { id: "faq", label: "Вопросы (FAQ)" },
  { id: "contact", label: "Контакты" },
  { id: "inquiry", label: "Запрос и форма" },
  { id: "legal", label: "Правовая информация" },
  { id: "app", label: "Приложение (Mini App)" },
  { id: "premium", label: "Клуб и премиум" },
  { id: "privacy", label: "Приватность" },
  { id: "nav", label: "Меню и кнопки" },
  { id: "footer", label: "Подвал сайта" },
  { id: "other", label: "Прочее" },
];

const SECTION_OF: Record<string, string> = {
  form: "inquiry",
  confirm: "inquiry",
  book: "inquiry",
  cta: "nav",
  priv: "privacy",
  shield: "privacy",
  cal: "inquiry",
  price: "profile",
  fav: "catalog",
  share: "profile",
  reviews: "profile",
  trust: "profile",
};

export function sectionOf(key: string): string {
  const head = key.split(".")[0];
  if (SECTION_OF[head]) return SECTION_OF[head];
  return TEXT_SECTIONS.some((s) => s.id === head) ? head : "other";
}

export function keysInSection(section: string): DictKey[] {
  return (Object.keys(ru) as DictKey[]).filter((k) => sectionOf(k) === section);
}

/** "@user", "t.me/user" or a full link → an openable Telegram link. */
export function telegramUrl(v: string): string {
  const s = v.trim();
  if (/^https?:\/\//i.test(s)) return s;
  const user = s.replace(/^(?:t\.me\/|telegram\.me\/)/i, "").replace(/^@/, "");
  return `https://t.me/${user}`;
}

/** "+971 50 123 45 67", "wa.me/…" or a full link → an openable WhatsApp link. */
export function whatsappUrl(v: string): string {
  const s = v.trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (/^wa\.me\//i.test(s)) return `https://${s}`;
  return `https://wa.me/${s.replace(/\D/g, "")}`;
}

// encodeURIComponent, not URLSearchParams: messengers show "+" literally.
const draft = (text: string) => `?text=${encodeURIComponent(text)}`;

/**
 * Link that opens a chat with the manager with `text` already typed in.
 * Telegram is preferred (t.me/<username>?text=…), then WhatsApp (wa.me/…?text=…).
 * Null when neither is configured.
 */
export function managerChatLink(
  c: { telegram?: string; whatsapp?: string },
  text: string,
): { url: string; telegram: boolean } | null {
  // Contacts are free text typed by the owner: a malformed value must not throw
  // during render (it would take every profile page down), it is just skipped.
  const parse = (raw: string) => {
    try {
      const url = new URL(raw);
      return /^https?:$/.test(url.protocol) ? url : null;
    } catch {
      return null;
    }
  };
  const tgUrl = c.telegram?.trim() ? parse(telegramUrl(c.telegram)) : null;
  if (tgUrl && tgUrl.pathname !== "/") {
    // Only a public username accepts a draft; invite links (+… / joinchat) do not.
    if (/^\/[A-Za-z0-9_]{4,}$/.test(tgUrl.pathname)) tgUrl.search = draft(text);
    return { url: tgUrl.toString(), telegram: true };
  }
  const waUrl = c.whatsapp?.trim() ? parse(whatsappUrl(c.whatsapp)) : null;
  // "wa.me/" without a number opens nothing useful.
  if (waUrl && waUrl.pathname !== "/") {
    waUrl.search = draft(text);
    return { url: waUrl.toString(), telegram: false };
  }
  return null;
}

/** The draft a guest sends when asking about a profile's terms. */
export function priceRequestText(o: {
  locale: string;
  name: string;
  age: number;
  city?: string;
  /** Preferred date, already formatted for the reader. */
  date?: string;
  url: string;
}): string {
  const who = `${o.name}, ${o.age}${o.city ? ` · ${o.city}` : ""}`;
  return o.locale === "ru"
    ? `Здравствуйте! Хочу узнать стоимость и условия.\nАнкета: ${who}${o.date ? `\nДата: ${o.date}` : ""}\n${o.url}`
    : `Hello! I would like to know the rates and terms.\nProfile: ${who}${o.date ? `\nDate: ${o.date}` : ""}\n${o.url}`;
}
