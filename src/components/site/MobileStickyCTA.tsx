import { Link, useRouterState } from "@tanstack/react-router";

export function MobileStickyCTA() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  if (path.startsWith("/_authenticated") || path.startsWith("/login") || path.startsWith("/admin")) return null;
  return (
    <div className="md:hidden fixed bottom-0 inset-x-0 z-30 glass-strong border-t border-gold/20 px-4 py-3 flex gap-2 safe-bottom">
      <Link
        to="/profiles"
        className="flex-1 text-center text-[11px] uppercase tracking-[0.2em] py-3 gold-border text-ivory"
      >
        Анкеты
      </Link>
      <Link
        to="/contact"
        className="flex-1 text-center text-[11px] uppercase tracking-[0.2em] py-3 bg-gold text-onyx"
      >
        Частный запрос
      </Link>
    </div>
  );
}
