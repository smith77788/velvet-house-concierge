import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { Reveal } from "@/components/site/Reveal";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { useBackButton, haptic } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";

export const Route = createFileRoute("/about")({
  head: ({ match }) =>
    seo({ ...SEO_COPY.about, path: "/about", locale: localeFromSearch(match.search) }),
  component: AboutPage,
});

const pad = (n: number) => String(n).padStart(2, "0");

function AboutPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  useBackButton(() => nav({ to: "/" }));

  const principles: { title: DictKey; desc: DictKey }[] = [
    { title: "about.p1.title", desc: "about.p1.desc" },
    { title: "about.p2.title", desc: "about.p2.desc" },
    { title: "about.p3.title", desc: "about.p3.desc" },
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
        <ol className="mt-10 md:mt-14 grid md:grid-cols-3 gap-x-10 gap-y-12">
          {principles.map((p, i) => (
            <Reveal as="li" key={p.title} delay={i * 0.08} className="border-t border-gold-line pt-6">
              <span className="meta text-ink-muted">{pad(i + 1)}</span>
              <h2 className="mt-5 display-sm text-ink">{t(p.title)}</h2>
              <p className="mt-3 text-[0.9375rem] leading-relaxed text-ink-2">{t(p.desc)}</p>
            </Reveal>
          ))}
        </ol>
      </section>

      <section className="container-page mt-20 md:mt-28">
        <Reveal className="grid md:grid-cols-12 gap-6 md:gap-10 items-end py-10 md:py-14 border-y border-line">
          <p className="md:col-span-8 text-[13px] leading-relaxed text-ink-muted max-w-xl">
            {t("about.disclaimer")}
          </p>
          <div className="md:col-span-4 md:justify-self-end">
            <Link
              to="/contact"
              onClick={() => haptic.tap()}
              className="btn-secondary w-full md:w-auto"
            >
              {t("cta.inquiry")}
            </Link>
          </div>
        </Reveal>
      </section>

      <MoreLinks />
    </>
  );
}
