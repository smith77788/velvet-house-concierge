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
      <section className="container-page pt-6 md:pt-14 pb-6 md:pb-10">
        <SectionTitle
          as="h1"
          size="lg"
          eyebrow={t("services.eyebrow")}
          title={t("services.title")}
          rule={false}
        >
          {t("services.lede")}
        </SectionTitle>
      </section>

      {/* Formats: compact velvet cards */}
      <section className="container-page">
        <ol className="grid md:grid-cols-2 gap-3 md:gap-4">
          {items.map((s, i) => (
            <Reveal
              as="li"
              key={s.title}
              delay={(i % 2) * 0.06}
              className="svc-card grid grid-cols-[2.25rem_minmax(0,1fr)] md:grid-cols-[3rem_minmax(0,1fr)] gap-x-3"
            >
              <span className="numeral text-[1.375rem] md:text-[1.75rem] leading-none pt-0.5">
                {pad(i + 1)}
              </span>
              <div>
                <h2 className="serif text-[1.1875rem] md:text-[1.375rem] leading-tight text-ink">
                  {t(s.title)}
                </h2>
                <p className="mt-1.5 text-[0.875rem] leading-normal text-ink-2 max-w-md">
                  {t(s.desc)}
                </p>
              </div>
            </Reveal>
          ))}
        </ol>
      </section>

      {/* How it works */}
      <section className="mt-10 md:mt-16 py-10 md:py-16 band-velvet">
        <div className="container-page">
          <SectionTitle eyebrow={t("home.how.eyebrow")} title={t("services.how.title")} />
          <ol className="mt-6 md:mt-10 grid md:grid-cols-3 gap-3 md:gap-4">
            {steps.map((s, i) => (
              <Reveal as="li" key={s} delay={i * 0.08} className="svc-step flex items-center gap-4">
                <span className="svc-step-num numeral text-gold-metal">{i + 1}</span>
                <p className="text-[0.9375rem] leading-snug text-ink-2">{t(s)}</p>
              </Reveal>
            ))}
          </ol>
          <div className="mt-7 md:mt-10 flex flex-wrap gap-3">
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
