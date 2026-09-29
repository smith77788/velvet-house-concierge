import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { ru, type DictKey } from "./locales/ru";
import { en } from "./locales/en";
import { DEFAULT_LOCALE, LOCALES, type LocaleCode } from "./site";
import { getTelegramUser } from "./telegram";

const DICTS: Record<LocaleCode, Partial<Record<DictKey, string>>> = { ru, en };

type I18nCtx = {
  locale: LocaleCode;
  dir: "ltr" | "rtl";
  setLocale: (l: LocaleCode) => void;
  t: (key: DictKey) => string;
};

const Ctx = createContext<I18nCtx | null>(null);

const STORAGE_KEY = "vh_locale";

function detectLocale(): LocaleCode {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  try {
    const saved = localStorage.getItem(STORAGE_KEY) as LocaleCode | null;
    if (saved && LOCALES.some((l) => l.code === saved)) return saved;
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

  const dir = useMemo(() => LOCALES.find((l) => l.code === locale)?.dir ?? "ltr", [locale]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  const setLocale = (l: LocaleCode) => {
    setLocaleState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      /* ignore */
    }
  };

  const t = useMemo(() => {
    const dict = DICTS[locale] ?? {};
    return (key: DictKey): string => dict[key] ?? ru[key] ?? key;
  }, [locale]);

  const value = useMemo<I18nCtx>(() => ({ locale, dir, setLocale, t }), [locale, dir, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}
