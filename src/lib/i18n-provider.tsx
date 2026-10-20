import { useCallback, useEffect, useMemo } from "react";
import { useNavigate } from "@tanstack/react-router";
import { DEFAULT_LOCALE, isEnabledLocale, localeDir, type LocaleCode } from "./site";
import { useSiteContent } from "./useCatalog";
import { isAutomatedAgent } from "./locale-redirect";
import {
  I18nContext,
  LOCALE_STORAGE_KEY,
  detectLocale,
  makeTranslator,
  formatDate,
  formatNumber,
  formatTime,
  useActiveLocale,
  type I18nCtx,
} from "./i18n";

/**
 * The URL is the source of truth for the language (`?lang=en`, `?lang=ar`;
 * Russian has no param), so the server renders the same language search
 * engines and shared links see. A visitor arriving on a bare URL is moved to
 * their saved / Telegram / browser language once, on the client. A switch
 * keeps the previous language on screen until the new dictionary chunk has
 * loaded (the root route's beforeLoad awaits it).
 */
export function I18nProvider({ children }: { children: React.ReactNode }) {
  const locale = useActiveLocale();
  const navigate = useNavigate();

  const switchTo = useCallback(
    (l: LocaleCode) =>
      navigate({
        // The literal current path, not ".": on a 404 "." resolves to the
        // nearest matched route (the root), which bounced visitors to home.
        to: window.location.pathname,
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
    // Crawlers index the language of the URL they fetched, not their own.
    if (isAutomatedAgent()) return;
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
        localStorage.setItem(LOCALE_STORAGE_KEY, l);
      } catch {
        /* ignore */
      }
      switchTo(l);
    },
    [switchTo],
  );

  const content = useSiteContent();
  const t = useMemo(() => makeTranslator(locale, content), [locale, content]);
  const formatters = useMemo(
    () => ({
      formatNumber: (value: number, options?: Intl.NumberFormatOptions) =>
        formatNumber(value, locale, options),
      formatDate: (value: Parameters<typeof formatDate>[0], options?: Intl.DateTimeFormatOptions) =>
        formatDate(value, locale, options),
      formatTime: (value: Parameters<typeof formatTime>[0], options?: Intl.DateTimeFormatOptions) =>
        formatTime(value, locale, options),
    }),
    [locale],
  );

  const brand = content.brand;
  const value = useMemo<I18nCtx>(
    () => ({ locale, dir, setLocale, t, brand, ...formatters }),
    [locale, dir, setLocale, t, brand, formatters],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
