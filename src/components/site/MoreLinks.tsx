import { CHAT_TEXT } from "@/lib/chat-text";
import { BRAND } from "@/lib/site";
import { Link } from "@tanstack/react-router";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { JoinLink } from "./PartnerLinks";
import { useEffect, useState } from "react";
import { BrandLockup } from "./BrandMark";
import { useI18n } from "@/lib/i18n";
import { cityName } from "@/lib/cities";
import { liveCities } from "@/lib/live-cities";
import { useCatalog } from "@/lib/useCatalog";
import { haptic } from "@/lib/telegram";
import { seenAsAdmin } from "@/lib/admin-hint";
import { VERIFY_TEXT } from "@/lib/verify-text";

/**
 * Site footer (rendered at the end of each top-level page). Editorial:
 * a statement line, three quiet link columns, legal small print.
 */
export function MoreLinks() {
  const { t, locale, brand } = useI18n();
  // Cities with profiles only; the public catalogue is in the SSR HTML too, so
  // the list is the same before and after hydration.
  const { profiles } = useCatalog();
  const cities = liveCities(profiles);
  // The admin shortcut only for a user the server has confirmed as an admin on
  // this device, in "My profile" or /admin (client-only to avoid a hydration
  // mismatch). Everyone else never sees it.
  const [adminClient, setAdminClient] = useState(false);
  useEffect(() => setAdminClient(seenAsAdmin()), []);

  const explore = [
    { to: "/profiles", label: t("nav.catalog") },
    { to: "/cities", label: t("nav.cities") },
    { to: "/services", label: t("nav.services") },
    { to: "/premium", label: t("nav.premium") },
    { to: "/privileges", label: t("nav.privileges") },
    { to: "/contact", label: t("nav.contact") },
  ];
  const house = [
    { to: "/about", label: t("nav.about") },
    { to: "/chats", label: CHAT_TEXT[locale].title },
    {
      to: "/studio",
      label:
        locale === "en" ? "Model cabinet" : locale === "ar" ? "لوحة العارضة" : "Кабинет модели",
    },
    { to: "/faq", label: t("nav.faq") },
    { to: "/verify", label: (VERIFY_TEXT[locale] ?? VERIFY_TEXT.en).shieldLink },
    { to: "/legal", label: t("nav.legal") },
    ...(adminClient ? [{ to: "/admin", label: t("footer.admin") }] : []),
  ];

  const linkCls =
    "relative hit-44 inline-flex items-center min-h-11 md:min-h-9 text-[0.875rem] md:text-[0.9375rem] text-ink-2 hover:text-ink transition-colors";
  // On phones the cities flow as one quiet line instead of a tall column.
  const cityCls =
    "relative hit-44 inline-flex items-center min-h-11 md:min-h-9 text-[13px] md:text-[0.9375rem] text-ink-2 hover:text-ink transition-colors";

  return (
    <footer className="app-footer mt-10 md:mt-24 border-t border-line">
      <div className="container-page pt-9 md:pt-16 pb-8 md:pb-10">
        <div className="grid gap-9 md:gap-12 md:grid-cols-12">
          <div className="app-footer-brand md:col-span-5">
            <Link
              to="/"
              onClick={() => haptic.tap()}
              className="inline-block"
              aria-label={brand.name}
            >
              <BrandLockup className="w-[9rem] md:w-[13.5rem]" />
            </Link>
            <p className="mt-4 md:mt-5 max-w-sm text-[13px] md:text-[0.9375rem] leading-relaxed text-ink-muted">
              {locale === "ru"
                ? brand.taglineRu
                : locale === "ar"
                  ? BRAND.taglineAr
                  : brand.taglineEn}
            </p>
            <Link
              to="/contact"
              onClick={() => haptic.tap()}
              className="mt-7 link-line text-[0.9375rem] text-ink max-md:hidden"
            >
              {t("cta.inquiry")} <span aria-hidden="true">→</span>
            </Link>
          </div>

          <nav
            aria-label={t("footer.nav")}
            className="app-footer-nav md:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-7 md:gap-y-10"
          >
            <FooterCol title={t("footer.explore")}>
              {explore.map((l) => (
                <li key={l.to}>
                  <Link to={l.to} onClick={() => haptic.tap()} className={linkCls}>
                    {l.label}
                  </Link>
                </li>
              ))}
            </FooterCol>
            <FooterCol title={t("footer.house")}>
              {house.map((l) => (
                <li key={l.to}>
                  <Link to={l.to} onClick={() => haptic.tap()} className={linkCls}>
                    {l.label}
                  </Link>
                </li>
              ))}
              <li>
                <JoinLink className={linkCls} />
              </li>
            </FooterCol>
            <FooterCol
              title={t("nav.cities")}
              className="app-footer-cities col-span-2 sm:col-span-1"
              listClassName="flex flex-wrap gap-x-4 sm:grid sm:grid-cols-1"
            >
              {cities.map((c) => (
                <li key={c.slug}>
                  <Link
                    to="/cities/$slug"
                    params={{ slug: c.slug }}
                    onClick={() => haptic.tap()}
                    className={cityCls}
                  >
                    {cityName(c.slug, locale)}
                  </Link>
                </li>
              ))}
            </FooterCol>
          </nav>
        </div>

        <div className="mt-9 md:mt-14 pt-6 border-t border-line flex flex-col md:flex-row md:items-start md:justify-between gap-3">
          <p className="max-w-xl text-[12px] leading-relaxed text-ink-muted">
            {t("footer.disclaimer")}
          </p>
          <div className="-ms-2 -my-3 shrink-0">
            <LanguageSwitcher />
          </div>
          <p className="text-[12px] text-ink-muted shrink-0">
            © {new Date().getFullYear()} {brand.name}. {t("footer.rights")}
          </p>
        </div>
      </div>
    </footer>
  );
}

function FooterCol({
  title,
  className = "",
  listClassName = "",
  children,
}: {
  title: string;
  className?: string;
  listClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <h2 className="meta text-ink-muted mb-2 md:mb-3 font-sans">{title}</h2>
      <ul className={listClassName}>{children}</ul>
    </div>
  );
}
