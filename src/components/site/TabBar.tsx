import { Link, useRouterState } from "@tanstack/react-router";
import { House, LayoutGrid, Globe, ConciergeBell, MessageCircle } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { haptic } from "@/lib/telegram";

const TABS: { to: string; icon: typeof House; key: DictKey }[] = [
  { to: "/", icon: House, key: "nav.home" },
  { to: "/profiles", icon: LayoutGrid, key: "nav.catalog" },
  { to: "/cities", icon: Globe, key: "nav.cities" },
  { to: "/services", icon: ConciergeBell, key: "nav.services" },
  { to: "/contact", icon: MessageCircle, key: "nav.contact" },
];

// Only shown on top-level sections; detail pages use the native BackButton
// and MainButton instead, which would otherwise collide with the tab bar.
const TOP_LEVEL = new Set(TABS.map((t) => t.to));

/**
 * Mobile tab bar (hidden ≥ md, where the top bar carries navigation).
 * Renders an in-flow spacer first so page content can never slide under it.
 */
export function TabBar() {
  const { t } = useI18n();
  const path = useRouterState({ select: (s) => s.location.pathname });
  if (!TOP_LEVEL.has(path)) return null;

  return (
    <>
      <div className="tabbar-spacer md:hidden" aria-hidden="true" />
      <nav
        aria-label={t("nav.primary")}
        style={{ viewTransitionName: "vh-tabbar" }}
        className="md:hidden fixed bottom-0 inset-x-0 z-40 surface-solid border-t border-line tab-safe"
      >
        <ul className="grid grid-cols-5 h-[var(--tabbar-h)] max-w-xl mx-auto">
          {TABS.map((tab) => {
            const active = path === tab.to;
            const Icon = tab.icon;
            return (
              <li key={tab.to} className="relative">
                <Link
                  to={tab.to}
                  onClick={() => {
                    if (!active) haptic.select();
                  }}
                  aria-current={active ? "page" : undefined}
                  className={`h-full flex flex-col items-center justify-center gap-[5px] transition-colors duration-300 ${
                    active ? "text-brand-2" : "text-ink-muted"
                  }`}
                >
                  <span
                    className={`absolute top-0 left-1/2 -translate-x-1/2 h-[1.5px] bg-brand transition-all duration-500 ${
                      active ? "w-5 opacity-100" : "w-0 opacity-0"
                    }`}
                    aria-hidden="true"
                  />
                  <Icon
                    className="w-[21px] h-[21px]"
                    strokeWidth={active ? 1.6 : 1.25}
                    aria-hidden="true"
                  />
                  <span
                    className={`text-[10.5px] leading-none tracking-[0.01em] ${
                      active ? "font-medium" : ""
                    }`}
                  >
                    {t(tab.key)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
