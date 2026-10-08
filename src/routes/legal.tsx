import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { useBackButton } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/legal")({
  head: () =>
    seo({
      title: "Правовая информация",
      description:
        "Политика конфиденциальности и условия использования сервиса Velvet House. Сервис доступен только совершеннолетним (18+).",
      path: "/legal",
    }),
  component: LegalPage,
});

const DOCS: { id: string; title: DictKey; lede: DictKey; items: DictKey[] }[] = [
  {
    id: "privacy",
    title: "legal.privacy",
    lede: "legal.privacy.lede",
    items: ["legal.privacy.1", "legal.privacy.2", "legal.privacy.3", "legal.privacy.4"],
  },
  {
    id: "terms",
    title: "legal.terms",
    lede: "legal.terms.lede",
    items: ["legal.terms.1", "legal.terms.2", "legal.terms.3", "legal.terms.4"],
  },
];

function LegalPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  useBackButton(() => nav({ to: "/" }));

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-10 md:pb-16">
        <SectionTitle as="h1" size="xl" eyebrow={t("legal.eyebrow")} title={t("legal.title")} rule={false} />
      </section>

      <section className="container-page grid md:grid-cols-12 gap-x-10 gap-y-10">
        {/* In-page index */}
        <nav aria-label={t("legal.title")} className="md:col-span-3">
          <ol className="md:sticky md:top-[calc(var(--topbar-h)+2rem)] border-t border-line">
            {DOCS.map((d, i) => (
              <li key={d.id} className="border-b border-line">
                <a
                  href={`#${d.id}`}
                  className="flex items-baseline gap-3 min-h-12 py-3 text-[0.9375rem] text-ink-2 hover:text-ink transition-colors"
                >
                  <span className="meta text-ink-muted">{String(i + 1).padStart(2, "0")}</span>
                  {t(d.title)}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="md:col-span-9 lg:col-span-7 space-y-16">
          <p className="text-[13px] leading-relaxed text-ink-2 bg-paper-2 px-5 py-4 border-s-2 border-ink/70">
            {t("legal.placeholder")}
          </p>

          {DOCS.map((d, i) => (
            <article key={d.id} id={d.id} className="scroll-mt-24">
              <p className="meta text-ink-muted">{String(i + 1).padStart(2, "0")}</p>
              <h2 className="mt-4 display-md text-ink">{t(d.title)}</h2>
              <p className="mt-3 text-[1rem] text-ink-muted">{t(d.lede)}</p>
              <ul className="mt-8 border-t border-line">
                {d.items.map((k) => (
                  <li
                    key={k}
                    className="py-4 border-b border-line text-[1rem] leading-[1.7] text-ink-2"
                  >
                    {t(k)}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
