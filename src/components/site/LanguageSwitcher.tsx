import { LOCALES } from "@/lib/site";

// LOCALES contains only enabled locales; scaffolded ones (e.g. "ar", disabled in
// LOCALE_REGISTRY until translated) are intentionally not offered here.
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";

export function LanguageSwitcher() {
  const { locale, setLocale } = useI18n();
  return (
    <div role="group" aria-label="Language" className="inline-flex items-center">
      {LOCALES.map((l, i) => {
        const active = l.code === locale;
        return (
          <span key={l.code} className="inline-flex items-center">
            {i > 0 && (
              <span className="h-3 w-px bg-line-strong" aria-hidden="true" />
            )}
            <button
              type="button"
              lang={l.htmlLang}
              title={l.nativeName}
              onClick={() => {
                haptic.select();
                setLocale(l.code);
              }}
              aria-pressed={active}
              className={`min-w-11 h-11 px-2 grid place-items-center meta transition-colors duration-300 ${
                active ? "text-ink" : "text-ink-muted hover:text-ink"
              }`}
            >
              <span
                className={`pb-0.5 border-b ${active ? "border-ink" : "border-transparent"}`}
              >
                {l.label}
              </span>
            </button>
          </span>
        );
      })}
    </div>
  );
}
