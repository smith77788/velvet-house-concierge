import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Lock, Gem, ShieldCheck } from "lucide-react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import { useBackButton } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/about")({
  head: () =>
    seo({
      title: "О компании",
      description:
        "Velvet House — частное агентство премиального сопровождения и lifestyle-консьержа. Приватность, вкус и надёжная организация на каждом этапе.",
      path: "/about",
    }),
  component: AboutPage,
});

function AboutPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  useBackButton(() => nav({ to: "/" }));

  const principles = [
    { icon: Lock, title: t("about.p1.title"), desc: t("about.p1.desc") },
    { icon: Gem, title: t("about.p2.title"), desc: t("about.p2.desc") },
    { icon: ShieldCheck, title: t("about.p3.title"), desc: t("about.p3.desc") },
  ];

  return (
    <>
      <section className="pt-8 pb-4">
        <div className="container-luxe">
          <SectionTitle eyebrow={t("about.eyebrow")} title={t("about.title")}>
            {t("about.lede")}
          </SectionTitle>
        </div>
      </section>

      <section className="pb-6">
        <div className="container-luxe">
          <div className="text-[10px] uppercase tracking-[0.25em] text-gold mb-4">
            {t("about.principles")}
          </div>
          <div className="grid gap-3">
            {principles.map((p, i) => (
              <motion.div
                key={p.title}
                initial={{ opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.05 }}
                className="bg-card gold-border p-5 flex gap-4"
              >
                <p.icon className="w-5 h-5 text-gold shrink-0 mt-0.5" strokeWidth={1.3} />
                <div>
                  <h3 className="serif text-lg text-ivory mb-1">{p.title}</h3>
                  <p className="text-sm text-ivory/60 leading-relaxed">{p.desc}</p>
                </div>
              </motion.div>
            ))}
          </div>
          <p className="mt-6 text-[11px] leading-relaxed text-ivory/40">{t("about.disclaimer")}</p>
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
