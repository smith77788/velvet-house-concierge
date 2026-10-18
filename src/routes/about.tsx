import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { Reveal } from "@/components/site/Reveal";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { haptic } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";
import { ArrowRight, Gem, Lock, ShieldCheck, type LucideIcon } from "lucide-react";
import { TrustNotes } from "@/components/site/TrustNotes";
import { useAppBack } from "@/lib/use-app-back";

export const Route = createFileRoute("/about")({
  head: ({ match }) =>
    seo({ ...SEO_COPY.about, path: "/about", locale: localeFromSearch(match.search) }),
  component: AboutPage,
});

function AboutPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  useAppBack(() => nav({ to: "/" }));

  const principles: { title: DictKey; desc: DictKey; icon: LucideIcon }[] = [
    { title: "about.p1.title", desc: "about.p1.desc", icon: Lock },
    { title: "about.p2.title", desc: "about.p2.desc", icon: Gem },
    { title: "about.p3.title", desc: "about.p3.desc", icon: ShieldCheck },
  ];

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-16 md:pb-24">
        <p className="meta text-ink-muted animate-fade-up">{t("about.eyebrow")}</p>
        <h1 className="mt-6 md:mt-8 display-xl text-ink max-w-5xl animate-fade-up delay-1">
          {t("about.title")}
        </h1>
        <div className="mt-10 md:mt-16 grid md:grid-cols-12 gap-x-10">
          <p className="md:col-start-5 md:col-span-8 lg:col-start-6 lg:col-span-7 serif font-light text-[1.5rem] md:text-[2.125rem] leading-[1.3] tracking-[-0.01em] text-ink text-pretty animate-fade-up delay-2">
            {t("about.lede")}
          </p>
        </div>
      </section>

      <section className="container-page">
        <SectionTitle
          index="01"
          eyebrow={t("about.principles")}
          title={t("about.principles.title")}
        />
        <ol className="mt-8 md:mt-12 grid md:grid-cols-3 gap-3 md:gap-4">
          {principles.map(({ title, desc, icon: Icon }, i) => (
            <Reveal
              as="li"
              key={title}
              delay={i * 0.08}
              className="svc-card about-card flex items-start gap-4 md:flex-col"
            >
              <span className="svc-step-num text-brand" aria-hidden="true">
                <Icon className="w-[1.1rem] h-[1.1rem]" strokeWidth={1.3} />
              </span>
              <div>
                <h2 className="serif text-[1.3125rem] md:text-[1.625rem] leading-tight text-ink">
                  {t(title)}
                </h2>
                <p className="mt-1.5 text-[0.875rem] md:text-[0.9375rem] leading-relaxed text-ink-2">
                  {t(desc)}
                </p>
              </div>
            </Reveal>
          ))}
        </ol>
      </section>

      <section className="container-page mt-12 md:mt-20">
        <Reveal className="svc-card about-cta grid md:grid-cols-12 gap-6 md:gap-10 md:items-center">
          <div className="md:col-span-7">
            <p className="serif text-[1.375rem] md:text-[1.75rem] leading-snug text-ink text-pretty">
              {t("services.how.1")}
            </p>
            <TrustNotes className="mt-5" />
          </div>
          <div className="md:col-span-5 md:justify-self-end w-full md:w-auto">
            <Link
              to="/contact"
              onClick={() => haptic.tap()}
              className="btn-primary w-full md:w-auto"
            >
              {t("cta.inquiry")}
              <ArrowRight className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} aria-hidden="true" />
            </Link>
          </div>
        </Reveal>
        <p className="mt-6 max-w-xl text-[12px] leading-relaxed text-ink-muted">
          {t("about.disclaimer")}
        </p>
      </section>

      <MoreLinks />
    </>
  );
}
