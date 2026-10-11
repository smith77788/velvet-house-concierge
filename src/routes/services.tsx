import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { Reveal } from "@/components/site/Reveal";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { haptic } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";

export const Route = createFileRoute("/services")({
  head: ({ match }) =>
    seo({ ...SEO_COPY.services, path: "/services", locale: localeFromSearch(match.search) }),
  component: ServicesPage,
});

const pad = (n: number) => String(n).padStart(2, "0");

function ServicesPage() {
  const { t } = useI18n();
  const items: { title: DictKey; desc: DictKey }[] = [
    { title: "services.1.title", desc: "services.1.desc" },
    { title: "services.2.title", desc: "services.2.desc" },
    { title: "services.3.title", desc: "services.3.desc" },
    { title: "services.4.title", desc: "services.4.desc" },
    { title: "services.5.title", desc: "services.5.desc" },
    { title: "services.6.title", desc: "services.6.desc" },
  ];
  const steps: DictKey[] = ["services.how.1", "services.how.2", "services.how.3"];

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-14 md:pb-20">
        <SectionTitle
          as="h1"
          size="xl"
          eyebrow={t("services.eyebrow")}
          title={t("services.title")}
          rule={false}
        >
          {t("services.lede")}
        </SectionTitle>
      </section>

      {/* Formats — editorial index */}
      <section className="container-page">
        <ol className="grid md:grid-cols-2 gap-x-12 lg:gap-x-20 border-t border-line">
          {items.map((s, i) => (
            <Reveal
              as="li"
              key={s.title}
              delay={(i % 2) * 0.06}
              className="border-b border-line py-8 md:py-12 grid grid-cols-[2.75rem_minmax(0,1fr)] md:grid-cols-[4rem_minmax(0,1fr)] gap-x-4"
            >
              <span className="numeral text-[1.75rem] md:text-[2.25rem] leading-none text-ink-muted">
                {pad(i + 1)}
              </span>
              <div>
                <h2 className="display-sm text-ink">{t(s.title)}</h2>
                <p className="mt-3 text-[0.9375rem] leading-relaxed text-ink-2 max-w-md">
                  {t(s.desc)}
                </p>
              </div>
            </Reveal>
          ))}
        </ol>
      </section>

      {/* How it works */}
      <section className="mt-20 md:mt-32 py-20 md:py-28 bg-paper-2">
        <div className="container-page">
          <SectionTitle eyebrow={t("home.how.eyebrow")} title={t("services.how.title")} />
          <ol className="mt-12 md:mt-16 grid md:grid-cols-3 gap-x-10 gap-y-10">
            {steps.map((s, i) => (
              <Reveal as="li" key={s} delay={i * 0.08} className="border-t border-ink/80 pt-6">
                <span className="numeral text-[3.5rem] md:text-[4.5rem] leading-none text-ink">
                  {i + 1}
                </span>
                <p className="mt-5 text-[1.0625rem] leading-relaxed text-ink-2 max-w-xs">{t(s)}</p>
              </Reveal>
            ))}
          </ol>
          <div className="mt-14 flex flex-wrap gap-3">
            <Link to="/contact" onClick={() => haptic.tap()} className="btn-primary">
              {t("cta.inquiry")}
              <ArrowRight className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} aria-hidden="true" />
            </Link>
            <Link to="/premium" onClick={() => haptic.tap()} className="btn-secondary">
              {t("premium.title")}
            </Link>
          </div>
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
