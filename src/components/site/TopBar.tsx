import { Link, useRouterState } from "@tanstack/react-router";
import { MessageCircle, Search, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { appChatList } from "@/lib/model-chat.server";
import { useChatAuth } from "@/lib/use-chat-auth";
import { CHAT_TEXT } from "@/lib/chat-text";
import { useI18n } from "@/lib/i18n";
import { Wordmark } from "./Wordmark";
import { BrandMark } from "./BrandMark";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { ShieldButton } from "./PrivacyShield";
import type { DictKey } from "@/lib/locales/ru";
import { applyBrandChrome, getTelegramUser, haptic, tg } from "@/lib/telegram";

const PAPER_HEX = "#090807";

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

/** Unread messages across the person's chats with models (0 when signed out). */
function useChatUnread(): number {
  const { initData, ready } = useChatAuth();
  const { data } = useQuery({
    queryKey: ["app-chats"],
    queryFn: () => appChatList({ data: { initData } }),
    enabled: ready,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  return data?.chats.reduce((n, c) => n + c.unread, 0) ?? 0;
}

export function TopBar() {
  const { brand, t, locale } = useI18n();
  const unread = useChatUnread();
  const path = useRouterState({ select: (s) => s.location.pathname });
  // Read Telegram user only after mount: the server renders without it, and
  // a different first client render breaks hydration.
  const [user, setUser] = useState<ReturnType<typeof getTelegramUser>>();
  useChromeColor();

  useEffect(() => {
    const syncUser = () => setUser(getTelegramUser());
    syncUser();
    const timer = window.setTimeout(syncUser, 250);
    return () => window.clearTimeout(timer);
  }, []);

  // Brand name starts with a "•" ornament, so it is no fallback for initials.
  const initials = user?.first_name?.trim().slice(0, 1).toUpperCase();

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
          ) : initials ? (
            <span>{initials}</span>
          ) : (
            <UserRound aria-hidden="true" className="app-avatar-icon" />
          )}
        </Link>

        <Link to="/" onClick={() => haptic.tap()} className="app-brand" aria-label={brand.name}>
          <span className="app-brand-emblem" aria-hidden="true">
            <BrandMark />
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
          <ShieldButton />
          <Link
            to="/profiles"
            onClick={() => haptic.tap()}
            aria-label={t("catalog.search")}
            className={`app-icon-button app-search-button ${path === "/profiles" ? "is-active" : ""}`}
          >
            <Search aria-hidden="true" />
          </Link>
          <Link
            to="/chats"
            onClick={() => haptic.tap()}
            aria-label={unread ? `${CHAT_TEXT[locale].title}: ${unread}` : CHAT_TEXT[locale].title}
            className={`app-icon-button app-notification-button ${path.startsWith("/chats") ? "is-active" : ""}`}
          >
            <MessageCircle aria-hidden="true" />
            {unread > 0 && (
              <span className="app-chat-badge" aria-hidden="true">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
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
