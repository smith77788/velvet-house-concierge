import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { ru, type DictKey } from "./locales/ru";
import { en } from "./locales/en";
import { ar } from "./locales/ar";
import {
  DEFAULT_LOCALE,
  LOCALE_REGISTRY,
  LOCALES,
  isEnabledLocale,
  localeDir,
  type LocaleCode,
  type TextDir,
} from "./site";
import { getTelegramUser } from "./telegram";
import { useSiteContent } from "./useCatalog";
import { applyBrand, type SiteContent } from "./site-content";

// Every LocaleCode must have a dictionary (Record enforces it at compile time).
// Partial dictionaries fall back via LOCALE_REGISTRY[code].fallback, then to RU.
const DICTS: Record<LocaleCode, Partial<Record<DictKey, string>>> = { ru, en, ar };

type I18nCtx = {
  locale: LocaleCode;
  dir: TextDir;
  setLocale: (l: LocaleCode) => void;
  t: (key: DictKey) => string;
  /** Brand as edited by the owner in the admin (falls back to BRAND). */
  brand: SiteContent["brand"];
};

const Ctx = createContext<I18nCtx | null>(null);

const STORAGE_KEY = "vh_locale";

function detectLocale(): LocaleCode {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isEnabledLocale(saved)) return saved;
  } catch {
    /* ignore */
  }
  // Prefer the Telegram client language, then the browser language.
  const tgLang = getTelegramUser()?.language_code;
  const nav = tgLang || (typeof navigator !== "undefined" ? navigator.language : "");
  const code = (nav || "").slice(0, 2).toLowerCase();
  const match = LOCALES.find((l) => l.code === code);
  return match ? match.code : DEFAULT_LOCALE;
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(DEFAULT_LOCALE);

  // Resolve the real locale on the client after mount (SSR stays deterministic).
  useEffect(() => {
    setLocaleState(detectLocale());
  }, []);

  const dir = localeDir(locale);

  // SSR renders <html lang/dir> for DEFAULT_LOCALE (see __root.tsx); keep the
  // document in sync with the client-resolved locale.
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = LOCALE_REGISTRY[locale].htmlLang;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  const setLocale = (l: LocaleCode) => {
    if (!isEnabledLocale(l)) return; // scaffolded locales (e.g. ar) are not selectable yet
    setLocaleState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      /* ignore */
    }
  };

  // Owner overrides from the admin win over the code dictionaries.
  const content = useSiteContent();
  const t = useMemo(() => {
    const dict = DICTS[locale] ?? {};
    const fb = LOCALE_REGISTRY[locale]?.fallback;
    const fallbackDict = fb ? DICTS[fb] : undefined;
    const own = locale === "ru" || locale === "en" ? content.texts[locale] : undefined;
    const ownFallback = fb === "en" || fb === "ru" ? content.texts[fb] : undefined;
    return (key: DictKey): string =>
      applyBrand(
        own?.[key] ??
          dict[key] ??
          ownFallback?.[key] ??
          fallbackDict?.[key] ??
          content.texts.ru[key] ??
          ru[key] ??
          key,
        content.brand.name,
      );
  }, [locale, content]);

  const brand = content.brand;
  const value = useMemo<I18nCtx>(
    () => ({ locale, dir, setLocale, t, brand }),
    [locale, dir, t, brand],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}

/**
 * Like useI18n, but safe outside the provider (e.g. the root error boundary,
 * which replaces the whole tree). Falls back to the Russian dictionary.
 */
export function useTranslate(): (key: DictKey) => string {
  const ctx = useContext(Ctx);
  return ctx?.t ?? ((key: DictKey) => ru[key] ?? key);
}
