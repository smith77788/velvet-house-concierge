import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Wine, Briefcase, Plane, Users, Sparkles, Gem, ArrowRight } from "lucide-react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { haptic } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/services")({
  head: () =>
    seo({
      title: "Услуги и форматы сопровождения",
      description:
        "Светское и деловое сопровождение, поездки, частные приёмы и lifestyle-консьерж. Форматы описывают возможные сценарии; условия согласовываются индивидуально.",
      path: "/services",
    }),
  component: ServicesPage,
});

function ServicesPage() {
  const { t } = useI18n();
  const items: { icon: typeof Wine; title: DictKey; desc: DictKey }[] = [
    { icon: Wine, title: "services.1.title", desc: "services.1.desc" },
    { icon: Briefcase, title: "services.2.title", desc: "services.2.desc" },
    { icon: Plane, title: "services.3.title", desc: "services.3.desc" },
    { icon: Users, title: "services.4.title", desc: "services.4.desc" },
    { icon: Sparkles, title: "services.5.title", desc: "services.5.desc" },
    { icon: Gem, title: "services.6.title", desc: "services.6.desc" },
  ];
  const steps: DictKey[] = ["services.how.1", "services.how.2", "services.how.3"];

  return (
    <>
      <section className="pt-8 pb-4">
        <div className="container-luxe">
          <SectionTitle eyebrow={t("services.eyebrow")} title={t("services.title")}>
            {t("services.lede")}
          </SectionTitle>
        </div>
      </section>

      <section className="pb-6">
        <div className="container-luxe grid sm:grid-cols-2 gap-3">
          {items.map((s, i) => (
            <motion.div
              key={s.title}
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.05 }}
              className="bg-card gold-border p-5"
            >
              <s.icon className="w-5 h-5 text-gold mb-3" strokeWidth={1.3} />
              <h3 className="serif text-lg text-ivory mb-1.5">{t(s.title)}</h3>
              <p className="text-sm text-ivory/60 leading-relaxed">{t(s.desc)}</p>
            </motion.div>
          ))}
        </div>
      </section>

      <section className="py-10 bg-card/30">
        <div className="container-luxe">
          <h2 className="serif text-2xl text-ivory mb-6">{t("services.how.title")}</h2>
          <ol className="space-y-4">
            {steps.map((s, i) => (
              <li key={s} className="flex gap-4">
                <span className="serif text-2xl text-gold w-8 shrink-0">{i + 1}</span>
                <p className="text-ivory/75 leading-relaxed pt-1">{t(s)}</p>
              </li>
            ))}
          </ol>
          <Link
            to="/contact"
            onClick={() => haptic.tap()}
            className="mt-8 inline-flex items-center gap-2 px-7 py-3.5 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft transition-colors shadow-gold-glow"
          >
            {t("cta.inquiry")} <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
