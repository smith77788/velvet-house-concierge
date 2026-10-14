import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useRouterState } from "@tanstack/react-router";
import { ru, type DictKey } from "./locales/ru";
import { isLocaleLoaded, loadLocale, loadedDict, subscribeLocales } from "./locales/load";
import {
  DEFAULT_LOCALE,
  LOCALE_REGISTRY,
  LOCALES,
  isEnabledLocale,
  localeFromSearch,
  type LocaleCode,
  type TextDir,
} from "./site";
import { getTelegramUser } from "./telegram";
import { applyBrand, type SiteContent } from "./site-content";

// Hooks and helpers only; the provider component lives in i18n-provider.tsx
// so React Fast Refresh can hot-swap it.

// Locale dictionaries may be intentionally partial: missing copy falls back via
// LOCALE_REGISTRY[code].fallback, then to Russian. Only Russian is bundled;
// the others are loaded on demand (locales/load.ts).

/** Values accepted by the locale formatters. Date-only strings stay on UTC
 * noon so a user's time zone cannot move them to the previous day. */
export type LocalizedDateValue = Date | number | string;

function asDate(value: LocalizedDateValue): Date {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T12:00:00Z`);
  }
  return value instanceof Date ? value : new Date(value);
}

/** Format a number with the separators and numbering system of the locale. */
export function formatNumber(
  value: number,
  locale: LocaleCode,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(LOCALE_REGISTRY[locale].dateLocale, options).format(value);
}

/** Format a date without leaking the browser's default locale or time zone. */
export function formatDate(
  value: LocalizedDateValue,
  locale: LocaleCode,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" },
): string {
  return new Intl.DateTimeFormat(LOCALE_REGISTRY[locale].dateLocale, options).format(asDate(value));
}

/** Format a time consistently; callers can override the time zone when needed. */
export function formatTime(
  value: LocalizedDateValue,
  locale: LocaleCode,
  options: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" },
): string {
  return new Intl.DateTimeFormat(LOCALE_REGISTRY[locale].dateLocale, options).format(asDate(value));
}

export type I18nCtx = {
  locale: LocaleCode;
  dir: TextDir;
  setLocale: (l: LocaleCode) => void;
  t: (key: DictKey) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatDate: (value: LocalizedDateValue, options?: Intl.DateTimeFormatOptions) => string;
  formatTime: (value: LocalizedDateValue, options?: Intl.DateTimeFormatOptions) => string;
  /** Brand as edited by the owner in the admin (falls back to BRAND). */
  brand: SiteContent["brand"];
};

export const I18nContext = createContext<I18nCtx | null>(null);

export const LOCALE_STORAGE_KEY = "vh_locale";

/** Saved choice, then the Telegram client language, then the browser language. */
export function detectLocale(): LocaleCode {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isEnabledLocale(saved)) return saved;
  } catch {
    /* ignore */
  }
  const tgLang = getTelegramUser()?.language_code;
  const nav = tgLang || (typeof navigator !== "undefined" ? navigator.language : "");
  const code = (nav || "").slice(0, 2).toLowerCase();
  const match = LOCALES.find((l) => l.code === code);
  return match ? match.code : DEFAULT_LOCALE;
}

/** Language of the current URL (`?lang=xx`; absent = default). Server-safe. */
export function useUrlLocale(): LocaleCode {
  return useRouterState({ select: (s) => localeFromSearch(s.location.search) });
}

/**
 * Language to render: the URL language once its dictionary has loaded. The
 * router updates the URL before a switch has finished loading the new
 * dictionary chunk, so until then the page keeps the previous language
 * instead of flashing the Russian fallback.
 */
export function useActiveLocale(): LocaleCode {
  const urlLocale = useUrlLocale();
  const ready = useSyncExternalStore(
    subscribeLocales,
    () => isLocaleLoaded(urlLocale),
    () => isLocaleLoaded(urlLocale),
  );
  const [shown, setShown] = useState(urlLocale);
  if (ready && shown !== urlLocale) setShown(urlLocale);
  // Safety net; normally the root beforeLoad / router hydrate already loaded it.
  useEffect(() => {
    if (!ready) void loadLocale(urlLocale);
  }, [ready, urlLocale]);
  return ready ? urlLocale : shown;
}

/**
 * Translator for a locale. Owner overrides from the admin win over the code
 * dictionaries; missing keys fall back to the locale's fallback, then Russian.
 */
export function makeTranslator(
  locale: LocaleCode,
  content: Pick<SiteContent, "texts" | "brand">,
): (key: DictKey) => string {
  const dict = loadedDict(locale) ?? {};
  const fb = LOCALE_REGISTRY[locale]?.fallback;
  const fallbackDict = fb ? loadedDict(fb) : undefined;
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
}

export function useI18n(): I18nCtx {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}

/**
 * Like useI18n, but safe outside the provider (e.g. the root error boundary,
 * which replaces the whole tree). Falls back to the Russian dictionary.
 */
export function useTranslate(): (key: DictKey) => string {
  const ctx = useContext(I18nContext);
  return ctx?.t ?? ((key: DictKey) => ru[key] ?? key);
}

/**
 * Code-dictionary lookup outside React (route `head()`, structured data).
 * Owner edits from the admin are not applied here.
 */
export function translate(locale: LocaleCode, key: DictKey): string {
  const fb = LOCALE_REGISTRY[locale]?.fallback;
  return loadedDict(locale)?.[key] ?? (fb ? loadedDict(fb)?.[key] : undefined) ?? ru[key] ?? key;
}
