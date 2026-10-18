import { Link, useRouterState } from "@tanstack/react-router";
import { ConciergeBell, House, LayoutGrid, MessageCircle, UserRound } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { useChatUnread } from "@/lib/use-chat-unread";

const TABS: {
  to: "/" | "/profiles" | "/contact" | "/chats" | "/me";
  icon: LucideIcon;
  key: "home" | "catalog" | "request" | "chats" | "profile";
  center?: boolean;
}[] = [
  { to: "/", icon: House, key: "home" },
  { to: "/profiles", icon: LayoutGrid, key: "catalog" },
  { to: "/contact", icon: ConciergeBell, key: "request", center: true },
  // Chats with models used to hide behind an unlabelled top-bar icon; the
  // services stay one tap away on the home screen and in the footer.
  { to: "/chats", icon: MessageCircle, key: "chats" },
  { to: "/me", icon: UserRound, key: "profile" },
] as const;

// The tab bar also stays on the services page, now reached from the home screen.
const TOP_LEVEL: ReadonlySet<string> = new Set([...TABS.map((tab) => tab.to), "/services"]);

/**
 * The root shell must know whether the tab bar actually exists before it
 * reserves the fixed bottom layer. A React element is truthy even when the
 * component later returns null, so keeping this decision as a pure helper
 * prevents empty overlays on profile, chat, admin, and payment routes.
 */
export function shouldRenderTabBar(pathname: string) {
  return TOP_LEVEL.has(pathname);
}

function label(key: (typeof TABS)[number]["key"], locale: string) {
  if (locale === "en") {
    return {
      home: "Home",
      catalog: "Catalog",
      request: "Request",
      chats: "Chats",
      profile: "Profile",
    }[key];
  }
  if (locale === "ar") {
    return {
      home: "الرئيسية",
      catalog: "الكتالوج",
      request: "طلب",
      chats: "المحادثات",
      profile: "الملف",
    }[key];
  }
  return {
    home: "Главная",
    catalog: "Каталог",
    request: "Запрос",
    chats: "Чаты",
    profile: "Профиль",
  }[key];
}

export function TabBar({ embedded = false }: { embedded?: boolean }) {
  const { locale, t } = useI18n();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const unread = useChatUnread();
  if (!shouldRenderTabBar(path)) return null;

  return (
    <>
      {!embedded && <div className="tabbar-spacer lg:hidden" aria-hidden="true" />}
      <nav
        data-tabbar
        aria-label={t("nav.primary")}
        className={`app-tabbar${embedded ? " app-tabbar--embedded" : " tab-safe"}`}
      >
        <ul className="app-tabbar-list">
          {TABS.map((tab) => {
            const active = path === tab.to;
            const Icon = tab.icon;
            return (
              <li key={tab.to} className={tab.center ? "app-tab-center" : ""}>
                <Link
                  to={tab.to}
                  onClick={(e) => {
                    haptic.select();
                    if (!active) return;
                    // Tapping the open tab again brings its screen back to the top.
                    e.preventDefault();
                    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
                    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
                  }}
                  aria-current={active ? "page" : undefined}
                  aria-label={
                    tab.key === "chats" && unread > 0
                      ? `${label(tab.key, locale)}: ${unread}`
                      : undefined
                  }
                  className={`app-tab ${active ? "is-active" : ""} ${tab.center ? "is-center" : ""}`}
                >
                  <span className="app-tab-icon">
                    <Icon aria-hidden="true" />
                    {tab.key === "profile" && (
                      <span className="app-tab-status" aria-hidden="true" />
                    )}
                    {tab.key === "chats" && unread > 0 && (
                      <span className="app-chat-badge app-tab-badge" aria-hidden="true">
                        {unread > 99 ? "99+" : unread}
                      </span>
                    )}
                  </span>
                  <span>{label(tab.key, locale)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
