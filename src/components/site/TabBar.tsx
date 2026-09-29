import { Link, useRouterState } from "@tanstack/react-router";
import { Home, GalleryVerticalEnd, MapPin, Sparkles, MessageCircle } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { haptic } from "@/lib/telegram";

const TABS: { to: string; icon: typeof Home; key: DictKey }[] = [
  { to: "/", icon: Home, key: "nav.home" },
  { to: "/profiles", icon: GalleryVerticalEnd, key: "nav.catalog" },
  { to: "/cities", icon: MapPin, key: "nav.cities" },
  { to: "/services", icon: Sparkles, key: "nav.services" },
  { to: "/contact", icon: MessageCircle, key: "nav.contact" },
];

// Only shown on top-level sections; detail pages use the native BackButton
// and MainButton instead, which would otherwise collide with the tab bar.
const TOP_LEVEL = new Set(TABS.map((t) => t.to));

export function TabBar() {
  const { t } = useI18n();
  const path = useRouterState({ select: (s) => s.location.pathname });
  if (!TOP_LEVEL.has(path)) return null;

  return (
    <nav
      aria-label="Primary"
      className="fixed bottom-0 inset-x-0 z-30 glass-strong border-t border-gold/15 tab-safe"
    >
      <div className="container-luxe grid grid-cols-5">
        {TABS.map((tab) => {
          const active = path === tab.to;
          const Icon = tab.icon;
          return (
            <Link
              key={tab.to}
              to={tab.to}
              onClick={() => haptic.tap()}
              aria-current={active ? "page" : undefined}
              className={`flex flex-col items-center gap-1 py-2.5 transition-colors ${
                active ? "text-gold" : "text-ivory/50"
              }`}
            >
              <Icon className="w-5 h-5" strokeWidth={1.4} />
              <span className="text-[9px] uppercase tracking-[0.12em]">{t(tab.key)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
