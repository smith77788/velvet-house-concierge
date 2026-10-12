import { Link, useRouterState } from "@tanstack/react-router";
import { ConciergeBell, Heart, House, LayoutGrid, UserRound } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";

const TABS: {
  to: "/" | "/profiles" | "/contact" | "/services" | "/me";
  icon: LucideIcon;
  key: "home" | "catalog" | "request" | "services" | "profile";
  center?: boolean;
}[] = [
  { to: "/", icon: House, key: "home" },
  { to: "/profiles", icon: LayoutGrid, key: "catalog" },
  { to: "/contact", icon: ConciergeBell, key: "request", center: true },
  { to: "/services", icon: Heart, key: "services" },
  { to: "/me", icon: UserRound, key: "profile" },
] as const;

const TOP_LEVEL: ReadonlySet<string> = new Set(TABS.map((tab) => tab.to));

function label(key: (typeof TABS)[number]["key"], locale: string) {
  if (locale === "en") {
    return {
      home: "Home",
      catalog: "Catalog",
      request: "Request",
      services: "Services",
      profile: "Profile",
    }[key];
  }
  if (locale === "ar") {
    return {
      home: "الرئيسية",
      catalog: "الكتالوج",
      request: "طلب",
      services: "الخدمات",
      profile: "الملف",
    }[key];
  }
  return {
    home: "Главная",
    catalog: "Каталог",
    request: "Запрос",
    services: "Услуги",
    profile: "Профиль",
  }[key];
}

export function TabBar() {
  const { locale, t } = useI18n();
  const path = useRouterState({ select: (s) => s.location.pathname });
  if (!TOP_LEVEL.has(path)) return null;

  return (
    <>
      <div className="tabbar-spacer lg:hidden" aria-hidden="true" />
      <nav data-tabbar aria-label={t("nav.primary")} className="app-tabbar tab-safe">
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
                  className={`app-tab ${active ? "is-active" : ""} ${tab.center ? "is-center" : ""}`}
                >
                  <span className="app-tab-icon">
                    <Icon aria-hidden="true" />
                    {tab.key === "profile" && (
                      <span className="app-tab-status" aria-hidden="true" />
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
