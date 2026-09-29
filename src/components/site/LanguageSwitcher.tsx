import { LOCALES } from "@/lib/site";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";

export function LanguageSwitcher() {
  const { locale, setLocale } = useI18n();
  return (
    <div
      role="group"
      aria-label="Language"
      className="inline-flex items-center gap-1 rounded-full border border-gold/25 p-0.5"
    >
      {LOCALES.map((l) => {
        const active = l.code === locale;
        return (
          <button
            key={l.code}
            onClick={() => {
              haptic.select();
              setLocale(l.code);
            }}
            aria-pressed={active}
            className={`px-2.5 py-1 rounded-full text-[10px] uppercase tracking-[0.2em] transition-colors ${
              active ? "bg-gold text-onyx" : "text-ivory/60 hover:text-ivory"
            }`}
          >
            {l.label}
          </button>
        );
      })}
    </div>
  );
}
