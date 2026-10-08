import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SectionTitle } from "@/components/site/SectionTitle";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { useBackButton } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/faq")({
  head: () =>
    seo({
      title: "Частые вопросы",
      description:
        "Как оставить запрос, приватность, города присутствия, стоимость и условия использования сервиса Velvet House — ответы на частые вопросы.",
      path: "/faq",
    }),
  component: FaqPage,
});

function FaqPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  useBackButton(() => nav({ to: "/" }));

  const qa: { q: DictKey; a: DictKey }[] = [
    { q: "faq.q1", a: "faq.a1" },
    { q: "faq.q2", a: "faq.a2" },
    { q: "faq.q3", a: "faq.a3" },
    { q: "faq.q4", a: "faq.a4" },
    { q: "faq.q5", a: "faq.a5" },
  ];

  return (
    <>
      <section className="pt-8 pb-4">
        <div className="container-luxe">
          <SectionTitle eyebrow={t("faq.eyebrow")} title={t("faq.title")} />
        </div>
      </section>
      <section className="pb-8">
        <div className="container-luxe">
          <Accordion type="single" collapsible className="w-full">
            {qa.map((item, i) => (
              <AccordionItem key={i} value={`q-${i}`} className="border-b border-gold/15">
                <AccordionTrigger className="serif text-lg text-ivory hover:text-gold py-5 text-left [&[data-state=open]]:text-gold">
                  {t(item.q)}
                </AccordionTrigger>
                <AccordionContent className="text-ivory/65 text-sm leading-relaxed pb-5">
                  {t(item.a)}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>
      <MoreLinks />
    </>
  );
}
