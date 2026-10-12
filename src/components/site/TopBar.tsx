import { Link, useRouterState } from "@tanstack/react-router";
import { Bell, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { Wordmark } from "./Wordmark";
import { LanguageSwitcher } from "./LanguageSwitcher";
import type { DictKey } from "@/lib/locales/ru";
import { applyBrandChrome, haptic, tg } from "@/lib/telegram";

const PAPER_HEX = "#13070b";

/** Desktop navigation (≥ lg). Phones and the Mini App use the bottom tab bar. */
const NAV: { to: string; key: DictKey }[] = [
  { to: "/profiles", key: "nav.catalog" },
  { to: "/cities", key: "nav.cities" },
  { to: "/services", key: "nav.services" },
  { to: "/about", key: "nav.about" },
];

function useChromeColor() {
  useEffect(() => {
    const id = window.setTimeout(() => {
      applyBrandChrome();
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", PAPER_HEX);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);
}

export function TopBar() {
  const { brand, t } = useI18n();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [user, setUser] = useState(() => tg()?.initDataUnsafe.user);
  useChromeColor();

  useEffect(() => {
    const syncUser = () => setUser(tg()?.initDataUnsafe.user);
    syncUser();
    const timer = window.setTimeout(syncUser, 250);
    return () => window.clearTimeout(timer);
  }, []);

  const initials = user?.first_name?.slice(0, 1) || brand.name.slice(0, 1);

  return (
    <header className="app-topbar safe-top">
      <div className="container-page app-topbar-inner">
        <Link
          to="/me"
          onClick={() => haptic.tap()}
          aria-label={t("profile.details")}
          className="app-avatar"
        >
          {user?.photo_url ? (
            <img src={user.photo_url} alt="" width={38} height={38} referrerPolicy="no-referrer" />
          ) : (
            <span>{initials}</span>
          )}
        </Link>

        <Link to="/" onClick={() => haptic.tap()} className="app-brand" aria-label={brand.name}>
          <span className="app-brand-emblem" aria-hidden="true">
            <img src="/brand/trump-curves-mark.png" alt="" width={34} height={34} />
          </span>
          <span className="app-brand-copy">
            <span className="app-brand-kicker">{t("app.brand.kicker")}</span>
            <span className="app-brand-wordmark">
              <Wordmark />
            </span>
            <span className="app-brand-status">
              <i aria-hidden="true" />
              {t("app.online")}
            </span>
          </span>
        </Link>

        <nav aria-label={t("nav.primary")} className="app-desktop-nav">
          {NAV.map((n) => {
            const active = path === n.to || path.startsWith(`${n.to}/`);
            return (
              <Link
                key={n.to}
                to={n.to}
                aria-current={active ? "page" : undefined}
                className={active ? "is-active" : ""}
              >
                {t(n.key)}
              </Link>
            );
          })}
        </nav>

        <div className="app-topbar-actions">
          <div className="app-desktop-only">
            <LanguageSwitcher />
          </div>
          <Link
            to="/profiles"
            onClick={() => haptic.tap()}
            aria-label={t("catalog.search")}
            className={`app-icon-button ${path === "/profiles" ? "is-active" : ""}`}
          >
            <Search aria-hidden="true" />
          </Link>
          <Link
            to="/contact"
            onClick={() => haptic.tap()}
            aria-label={t("cta.concierge")}
            className="app-icon-button app-notification-button"
          >
            <Bell aria-hidden="true" />
          </Link>
          <Link
            to="/contact"
            onClick={() => haptic.tap()}
            className="app-desktop-only btn-primary btn-compact"
          >
            {t("cta.inquiry")}
          </Link>
        </div>
      </div>
    </header>
  );
}
