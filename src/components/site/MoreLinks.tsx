import { Link } from "@tanstack/react-router";
import { useI18n } from "@/lib/i18n";
import { BRAND } from "@/lib/site";
import { haptic } from "@/lib/telegram";

// Lightweight in-content footer with secondary navigation (About / FAQ / Legal).
// Replaces a heavy web footer — better suited to a Mini App.
export function MoreLinks() {
  const { t } = useI18n();
  const links = [
    { to: "/about", label: t("nav.about") },
    { to: "/faq", label: t("nav.faq") },
    { to: "/legal", label: t("nav.legal") },
  ];
  return (
    <div className="border-t border-gold/10 mt-8">
      <div className="container-luxe py-8">
        <nav className="flex flex-wrap gap-x-6 gap-y-3">
          {links.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              onClick={() => haptic.tap()}
              className="text-xs uppercase tracking-[0.2em] text-ivory/60 hover:text-gold transition-colors"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <p className="mt-6 text-[11px] leading-relaxed text-ivory/40">{t("footer.disclaimer")}</p>
        <p className="mt-3 text-[11px] text-ivory/30">
          © {new Date().getFullYear()} {BRAND.name}. {t("footer.rights")}
        </p>
      </div>
    </div>
  );
}
