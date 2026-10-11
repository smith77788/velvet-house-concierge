import { Link, useRouterState } from "@tanstack/react-router";
import { Wordmark } from "./Wordmark";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { UserRound } from "lucide-react";
import { haptic, tg } from "@/lib/telegram";

/** Brand ground tone — mirrored into the Telegram header and browser chrome. */
const PAPER_HEX = "#13070b";

const NAV: { to: string; key: DictKey }[] = [
  { to: "/profiles", key: "nav.catalog" },
  { to: "/cities", key: "nav.cities" },
  { to: "/services", key: "nav.services" },
  { to: "/about", key: "nav.about" },
];

/**
 * Keep native chrome (Telegram header, mobile browser UI) on the paper tone.
 * Runs after initTelegram() in the root component (child effects run first,
 * so it is deferred one task), without touching src/lib/telegram.ts.
 */
function useChromeColor() {
  useEffect(() => {
    const id = window.setTimeout(() => {
      const w = tg();
      try {
        w?.setHeaderColor(PAPER_HEX);
        w?.setBackgroundColor(PAPER_HEX);
      } catch {
        /* older clients */
      }
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", PAPER_HEX);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);
}

export function TopBar() {
  const { t, brand, locale } = useI18n();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [scrolled, setScrolled] = useState(false);
  useChromeColor();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      style={{ viewTransitionName: "vh-topbar" }}
      className={`sticky top-0 z-40 safe-top border-b transition-colors duration-500 ${
        // Transparent over the page's ambient glow at the top; solid once scrolled, so
        // content never shows through (Android WebViews often lack backdrop blur).
        scrolled ? "surface-solid border-line" : "border-transparent"
      }`}
    >
      <div className="container-page flex items-center justify-between gap-6 h-[var(--topbar-h)]">
        <Link
          to="/"
          onClick={() => haptic.tap()}
          className="serif text-[1.3125rem] leading-none tracking-[-0.01em] text-ink whitespace-nowrap"
          aria-label={brand.name}
        >
          <Wordmark />
        </Link>

        <nav aria-label={t("nav.primary")} className="hidden md:flex items-center gap-7">
          {NAV.map((n) => {
            const active = path === n.to || path.startsWith(`${n.to}/`);
            return (
              <Link
                key={n.to}
                to={n.to}
                aria-current={active ? "page" : undefined}
                className={`text-[0.875rem] transition-colors duration-300 ${
                  active ? "text-ink" : "text-ink-muted hover:text-ink"
                }`}
              >
                <span className={active ? "link-line" : ""}>{t(n.key)}</span>
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 md:gap-4">
          <LanguageSwitcher />
          <Link
            to="/me"
            onClick={() => haptic.tap()}
            aria-label={locale === "ru" ? "Мой профиль" : locale === "ar" ? "ملفي" : "My profile"}
            className={`w-9 h-9 grid place-items-center transition-colors ${
              path === "/me" ? "text-ink" : "text-ink-muted hover:text-ink"
            }`}
          >
            <UserRound className="w-[19px] h-[19px]" strokeWidth={1.4} />
          </Link>
          <div className="hidden md:block">
            <Link to="/contact" onClick={() => haptic.tap()} className="btn-primary btn-compact">
              {t("cta.inquiry")}
            </Link>
          </div>
        </div>
      </div>
    </header>
  );
}
