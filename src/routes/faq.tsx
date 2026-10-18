import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import * as AccordionPrimitive from "@radix-ui/react-accordion";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { Reveal } from "@/components/site/Reveal";
import { translate, useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { haptic } from "@/lib/telegram";
import { LOCALE_REGISTRY, localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";
import { useAppBack } from "@/lib/use-app-back";

const FAQ_KEYS: Array<[DictKey, DictKey]> = [
  ["faq.q1", "faq.a1"],
  ["faq.q2", "faq.a2"],
  ["faq.q3", "faq.a3"],
  ["faq.q4", "faq.a4"],
  ["faq.q5", "faq.a5"],
];

export const Route = createFileRoute("/faq")({
  head: ({ match }) => {
    const locale = localeFromSearch(match.search);
    return seo({
      ...SEO_COPY.faq,
      path: "/faq",
      locale,
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          inLanguage: LOCALE_REGISTRY[locale].htmlLang,
          mainEntity: FAQ_KEYS.map(([q, a]) => ({
            "@type": "Question",
            name: translate(locale, q),
            acceptedAnswer: { "@type": "Answer", text: translate(locale, a) },
          })),
        },
      ],
    });
  },
  component: FaqPage,
});

const pad = (n: number) => String(n).padStart(2, "0");

function FaqPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  useAppBack(() => nav({ to: "/" }));

  const qa = FAQ_KEYS.map(([q, a]) => ({ q, a }));

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-10 md:pb-16">
        <SectionTitle
          as="h1"
          size="xl"
          eyebrow={t("faq.eyebrow")}
          title={t("faq.title")}
          rule={false}
        />
      </section>

      <section className="container-page grid md:grid-cols-12 gap-x-10">
        <Reveal className="md:col-span-10 lg:col-span-9 md:col-start-2 lg:col-start-3">
          <AccordionPrimitive.Root type="single" collapsible className="border-t border-line">
            {qa.map((item, i) => (
              <AccordionPrimitive.Item
                key={item.q}
                value={`q-${i}`}
                className="border-b border-line"
              >
                <AccordionPrimitive.Header asChild>
                  <h2>
                    <AccordionPrimitive.Trigger
                      onClick={() => haptic.select()}
                      className="group w-full grid grid-cols-[2.25rem_minmax(0,1fr)_auto] md:grid-cols-[3.5rem_minmax(0,1fr)_auto] items-baseline gap-x-3 py-6 md:py-8 text-start"
                    >
                      <span className="meta text-ink-muted">{pad(i + 1)}</span>
                      <span className="serif text-[1.375rem] md:text-[1.75rem] leading-[1.2] tracking-[-0.01em] text-ink">
                        {t(item.q)}
                      </span>
                      <Plus
                        className="w-5 h-5 self-center text-ink-muted transition-transform duration-500 ease-[var(--ease-editorial)] group-data-[state=open]:rotate-45 group-hover:text-ink"
                        strokeWidth={1.25}
                        aria-hidden="true"
                      />
                    </AccordionPrimitive.Trigger>
                  </h2>
                </AccordionPrimitive.Header>
                <AccordionPrimitive.Content className="overflow-hidden data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down">
                  <p className="pb-8 ps-[calc(2.25rem+0.75rem)] md:ps-[calc(3.5rem+0.75rem)] pe-8 text-[1rem] leading-[1.7] text-ink-2 max-w-2xl">
                    {t(item.a)}
                  </p>
                </AccordionPrimitive.Content>
              </AccordionPrimitive.Item>
            ))}
          </AccordionPrimitive.Root>

          <div className="mt-14 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <p className="serif text-[1.375rem] text-ink">{t("faq.more")}</p>
            <Link to="/contact" onClick={() => haptic.tap()} className="btn-primary">
              {t("cta.inquiry")}
            </Link>
          </div>
        </Reveal>
      </section>

      <MoreLinks />
    </>
  );
}
