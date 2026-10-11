import { createContext, useCallback, useContext, useEffect, useMemo } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { ru, type DictKey } from "./locales/ru";
import { en } from "./locales/en";
import { ar } from "./locales/ar";
import {
  DEFAULT_LOCALE,
  LOCALE_REGISTRY,
  LOCALES,
  isEnabledLocale,
  localeDir,
  localeFromSearch,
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

/** Saved choice, then the Telegram client language, then the browser language. */
function detectLocale(): LocaleCode {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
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
 * The URL is the source of truth for the language (`?lang=en`, `?lang=ar`;
 * Russian has no param), so the server renders the same language search
 * engines and shared links see. A visitor arriving on a bare URL is moved to
 * their saved / Telegram / browser language once, on the client.
 */
export function I18nProvider({ children }: { children: React.ReactNode }) {
  const locale = useUrlLocale();
  const navigate = useNavigate();

  const switchTo = useCallback(
    (l: LocaleCode) =>
      navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({
          ...prev,
          lang: l === DEFAULT_LOCALE ? undefined : l,
        }),
        replace: true,
        resetScroll: false,
      } as never),
    [navigate],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).has("lang")) return;
    const detected = detectLocale();
    if (detected !== DEFAULT_LOCALE) switchTo(detected);
    // Only on first load: later navigation keeps ?lang via the root search middleware.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dir = localeDir(locale);

  const setLocale = useCallback(
    (l: LocaleCode) => {
      if (!isEnabledLocale(l)) return;
      try {
        localStorage.setItem(STORAGE_KEY, l);
      } catch {
        /* ignore */
      }
      switchTo(l);
    },
    [switchTo],
  );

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
    [locale, dir, setLocale, t, brand],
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

/**
 * Code-dictionary lookup outside React (route `head()`, structured data).
 * Owner edits from the admin are not applied here.
 */
export function translate(locale: LocaleCode, key: DictKey): string {
  const fb = LOCALE_REGISTRY[locale]?.fallback;
  return DICTS[locale]?.[key] ?? (fb ? DICTS[fb]?.[key] : undefined) ?? ru[key] ?? key;
}
