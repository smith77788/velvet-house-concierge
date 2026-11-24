import { Link, useCanGoBack, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { ChevronLeft, KeyRound, MessageCircle, Search, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useChatUnread } from "@/lib/use-chat-unread";
import { CHAT_TEXT } from "@/lib/chat-text";
import { useI18n } from "@/lib/i18n";
import { Wordmark } from "./Wordmark";
import { BrandMark } from "./BrandMark";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { ShieldButton } from "./PrivacyShield";
import { openCommandPalette } from "@/lib/command-palette";
import type { DictKey } from "@/lib/locales/ru";
import { applyBrandChrome, getTelegramUser, haptic, launchContext, tg } from "@/lib/telegram";
import { useConciergeStatus } from "@/lib/useConciergeStatus";
import { plainBrandName } from "@/lib/brand-name";
import { shouldRenderTabBar } from "./TabBar";

const PAPER_HEX = "#111318";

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

/**
 * Shrinks the wordmark (down to ~11px) until the whole name fits its slot, so
 * a longer owner-set brand reads in full instead of ending in "…".
 */
function useFitWordmark(text: string) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      el.style.fontSize = "";
      let size = parseFloat(getComputedStyle(el).fontSize);
      while (el.scrollWidth > el.clientWidth + 1 && size > 11) {
        size -= 0.5;
        el.style.fontSize = `${size}px`;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    if (el.parentElement) observer.observe(el.parentElement);
    void document.fonts?.ready.then(fit);
    return () => observer.disconnect();
  }, [text]);
  return ref;
}

export function TopBar() {
  const { brand, t, locale } = useI18n();
  const concierge = useConciergeStatus();
  const unread = useChatUnread();
  const path = useRouterState({ select: (s) => s.location.pathname });
  // Read Telegram user only after mount: the server renders without it, and
  // a different first client render breaks hydration.
  const [user, setUser] = useState<ReturnType<typeof getTelegramUser>>();
  useChromeColor();
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  // Telegram draws its own Back button; a browser on a phone gets one here,
  // on inner screens (no tab bar), in place of the avatar.
  const [inTelegram, setInTelegram] = useState(true);
  useEffect(() => setInTelegram(launchContext() === "telegram"), []);
  const withTabBar = shouldRenderTabBar(path);
  const webBack = !withTabBar && !inTelegram;

  useEffect(() => {
    const syncUser = () => setUser(getTelegramUser());
    syncUser();
    const timer = window.setTimeout(syncUser, 250);
    return () => window.clearTimeout(timer);
  }, []);

  // Brand name starts with a "•" ornament, so it is no fallback for initials.
  const initials = user?.first_name?.trim().slice(0, 1).toUpperCase();
  // The top bar has room for the name, not for its ornaments.
  const barName = plainBrandName(brand.name);
  const wordmarkRef = useFitWordmark(barName);

  return (
    // Where the bottom tab bar is shown, it already carries Profile and Chats:
    // on phones the top bar drops those duplicates and names the club button.
    <header
      className="app-topbar"
      data-with-tabbar={withTabBar ? "" : undefined}
      data-web-back={webBack ? "" : undefined}
    >
      <div className="container-page app-topbar-inner">
        {webBack && (
          <button
            type="button"
            onClick={() => {
              haptic.tap();
              if (canGoBack) router.history.back();
              else navigate({ to: path.startsWith("/profiles/") ? "/profiles" : "/" });
            }}
            aria-label={t("cta.back")}
            className="app-icon-button app-back-button"
          >
            <ChevronLeft className="rtl:rotate-180" aria-hidden="true" />
          </button>
        )}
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
            <span ref={wordmarkRef} className="app-brand-wordmark">
              <Wordmark name={barName} />
            </span>
            <span className="app-brand-status" data-off={concierge.open ? undefined : ""}>
              <i aria-hidden="true" />
              {concierge.label}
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
            to="/premium"
            onClick={() => haptic.tap()}
            aria-label={t("premium.cta.action")}
            title={t("premium.cta.action")}
            className={`app-icon-button app-premium-button ${path === "/premium" ? "is-active" : ""}`}
          >
            <KeyRound aria-hidden="true" />
            <span className="app-premium-dot" aria-hidden="true" />
            <span className="app-premium-label">{t("premium.cta.short")}</span>
          </Link>
          <Link
            to="/profiles"
            onClick={(e) => {
              haptic.tap();
              // Desktop: quick search over profiles, cities and pages (also ⌘K / Ctrl+K).
              if (window.matchMedia("(min-width: 1024px)").matches) {
                e.preventDefault();
                openCommandPalette();
              }
            }}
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
