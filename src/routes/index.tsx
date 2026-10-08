import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ArrowRight, Globe2, Lock, Sparkles, Crown } from "lucide-react";
import { useMemo } from "react";
import { filterProfiles } from "@/lib/profiles";
import { useCatalog } from "@/lib/useCatalog";
import { CITIES } from "@/lib/cities";
import { ProfileCard } from "@/components/site/ProfileCard";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/")({
  head: () =>
    seo({
      title: "Velvet House — частное международное агентство сопровождения",
      description:
        "Премиальное светское сопровождение и lifestyle-консьерж для приёмов, деловых и культурных событий, поездок. Москва, Санкт-Петербург, города России, Дубай и Абу-Даби.",
      path: "/",
    }),
  component: HomePage,
});

function HomePage() {
  const { t, locale } = useI18n();
  const { profiles, isLoading } = useCatalog();
  const featured = useMemo(
    () => filterProfiles(profiles, { featuredOnly: true, limit: 6 }),
    [profiles],
  );

  const why = [
    { icon: Lock, title: t("home.why.1.title"), desc: t("home.why.1.desc") },
    { icon: Crown, title: t("home.why.2.title"), desc: t("home.why.2.desc") },
    { icon: Globe2, title: t("home.why.3.title"), desc: t("home.why.3.desc") },
    { icon: Sparkles, title: t("home.why.4.title"), desc: t("home.why.4.desc") },
  ];

  return (
    <>
      {/* HERO */}
      <section className="relative overflow-hidden noise">
        <div className="absolute inset-0 gradient-onyx" />
        <div
          className="absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              "radial-gradient(ellipse at 25% 15%, oklch(0.78 0.11 85 / 0.16), transparent 55%), radial-gradient(ellipse at 80% 85%, oklch(0.78 0.11 85 / 0.09), transparent 55%)",
          }}
        />
        <div className="relative container-luxe pt-16 pb-14">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="text-[10px] uppercase tracking-[0.35em] text-gold mb-6">
              — {t("home.eyebrow")}
            </div>
            <h1 className="serif text-4xl sm:text-5xl lg:text-6xl text-ivory leading-[0.98] text-balance">
              {t("home.h1a")}
              <br />
              <em className="not-italic text-gold">{t("home.h1b")}</em>
            </h1>
            <p className="mt-6 text-base text-ivory/70 max-w-md leading-relaxed">
              {t("home.lede")}
            </p>
            <div className="mt-8 flex flex-col sm:flex-row gap-3">
              <Link
                to="/profiles"
                onClick={() => haptic.tap()}
                className="group inline-flex items-center justify-center gap-2.5 px-7 py-3.5 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft transition-all shadow-gold-glow"
              >
                {t("cta.catalog")}
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
              </Link>
              <Link
                to="/contact"
                onClick={() => haptic.tap()}
                className="inline-flex items-center justify-center gap-2 px-7 py-3.5 gold-border text-ivory text-xs uppercase tracking-[0.25em] hover:bg-ivory/5 transition-colors"
              >
                {t("cta.inquiry")}
              </Link>
            </div>
          </motion.div>
        </div>
      </section>

      {/* FEATURED */}
      <section className="py-14">
        <div className="container-luxe">
          <div className="flex items-end justify-between gap-4 mb-8">
            <SectionTitle eyebrow={t("home.featured.eyebrow")} title={t("home.featured.title")} />
            <Link
              to="/profiles"
              className="shrink-0 text-[11px] uppercase tracking-[0.2em] text-gold gold-underline"
            >
              {t("cta.allCatalog")} →
            </Link>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
            {isLoading && featured.length === 0
              ? Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="aspect-[3/4] bg-card animate-pulse gold-border" />
                ))
              : featured.map((p, i) => <ProfileCard key={p.id} profile={p} index={i} />)}
          </div>
        </div>
      </section>

      {/* WHY */}
      <section className="py-14 bg-gradient-to-b from-onyx to-card/40">
        <div className="container-luxe">
          <SectionTitle eyebrow={t("home.why.eyebrow")} title={t("home.why.title")}>
            {t("home.why.lede")}
          </SectionTitle>
          <div className="mt-10 grid sm:grid-cols-2 gap-px bg-gold/15">
            {why.map((item, i) => (
              <motion.div
                key={item.title}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.06 }}
                className="bg-card p-6"
              >
                <item.icon className="w-5 h-5 text-gold mb-4" strokeWidth={1.3} />
                <h3 className="serif text-xl text-ivory mb-2">{item.title}</h3>
                <p className="text-sm text-ivory/60 leading-relaxed">{item.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* GEOGRAPHY */}
      <section className="py-14">
        <div className="container-luxe">
          <SectionTitle eyebrow={t("home.geo.eyebrow")} title={t("home.geo.title")}>
            {t("home.geo.lede")}
          </SectionTitle>
          <div className="mt-8 flex flex-wrap gap-2.5">
            {CITIES.map((c) => (
              <Link
                key={c.slug}
                to="/cities/$slug"
                params={{ slug: c.slug }}
                onClick={() => haptic.tap()}
                className="px-4 py-2 gold-border text-sm text-ivory/85 hover:text-gold hover:border-gold transition-colors"
              >
                {locale === "ru" ? c.ru : c.en}
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-14">
        <div className="container-luxe">
          <div className="glass p-8 text-center">
            <h2 className="serif text-2xl md:text-3xl text-ivory">{t("home.cta.title")}</h2>
            <p className="mt-3 text-sm text-ivory/65 max-w-sm mx-auto">{t("home.cta.lede")}</p>
            <Link
              to="/contact"
              onClick={() => haptic.tap()}
              className="mt-6 inline-flex items-center gap-2 px-8 py-3.5 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft transition-colors shadow-gold-glow"
            >
              {t("cta.inquiry")} <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
