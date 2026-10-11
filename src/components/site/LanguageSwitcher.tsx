import { Link } from "@tanstack/react-router";
import { DEFAULT_LOCALE, LOCALES } from "@/lib/site";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";

// Real links (same page, `?lang=xx`) rather than buttons: search engines follow
// them to every language version, and they work without JavaScript.
export function LanguageSwitcher() {
  const { locale, setLocale } = useI18n();
  return (
    <div role="group" aria-label="Language" className="inline-flex items-center">
      {LOCALES.map((l, i) => {
        const active = l.code === locale;
        return (
          <span key={l.code} className="inline-flex items-center">
            {i > 0 && <span className="h-3 w-px bg-line-strong" aria-hidden="true" />}
            <Link
              to="."
              search={
                ((prev: Record<string, unknown>) => ({
                  ...prev,
                  lang: l.code === DEFAULT_LOCALE ? undefined : l.code,
                })) as never
              }
              replace
              // Only the current language counts as active (the router would
              // also match RU, whose link simply has no ?lang).
              activeOptions={{ includeSearch: true, explicitUndefined: true }}
              resetScroll={false}
              hrefLang={l.htmlLang}
              lang={l.htmlLang}
              title={l.nativeName}
              onClick={(e) => {
                e.preventDefault();
                haptic.select();
                setLocale(l.code);
              }}
              aria-current={active ? "true" : undefined}
              className={`min-w-11 h-11 px-2 grid place-items-center meta transition-colors duration-300 ${
                active ? "text-ink" : "text-ink-muted hover:text-ink"
              }`}
            >
              <span className={`pb-0.5 border-b ${active ? "border-brand" : "border-transparent"}`}>
                {l.label}
              </span>
            </Link>
          </span>
        );
      })}
    </div>
  );
}
