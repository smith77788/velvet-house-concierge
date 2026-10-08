import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { CITIES, COUNTRIES, type Country } from "@/lib/cities";
import { countByCity } from "@/lib/profiles";
import { useCatalog } from "@/lib/useCatalog";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/cities")({
  head: () =>
    seo({
      title: "Города присутствия",
      description:
        "География Velvet House: Москва, Санкт-Петербург, Сочи, Екатеринбург, Казань, Новосибирск, Дубай и Абу-Даби. Выберите город, чтобы узнать формат сопровождения.",
      path: "/cities",
    }),
  component: CitiesPage,
});

function CitiesPage() {
  const { t, locale } = useI18n();
  const { profiles } = useCatalog();
  const groups = (Object.keys(COUNTRIES) as Country[]).map((code) => ({
    code,
    name: locale === "ru" ? COUNTRIES[code].ru : COUNTRIES[code].en,
    cities: CITIES.filter((c) => c.country === code),
  }));

  return (
    <>
      <section className="pt-8 pb-4">
        <div className="container-luxe">
          <SectionTitle eyebrow={t("cities.eyebrow")} title={t("cities.title")}>
            {t("cities.lede")}
          </SectionTitle>
        </div>
      </section>

      <section className="pb-8">
        <div className="container-luxe space-y-8">
          {groups.map((g) => (
            <div key={g.code}>
              <div className="text-[11px] uppercase tracking-[0.25em] text-gold mb-4">{g.name}</div>
              <div className="grid gap-3">
                {g.cities.map((c, i) => {
                  const count = countByCity(profiles, c.slug);
                  return (
                    <motion.div
                      key={c.slug}
                      initial={{ opacity: 0, y: 12 }}
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={{ once: true }}
                      transition={{ delay: i * 0.04 }}
                    >
                      <Link
                        to="/cities/$slug"
                        params={{ slug: c.slug }}
                        onClick={() => haptic.tap()}
                        className="group flex items-center justify-between gap-4 p-4 bg-card gold-border hover:border-gold transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="serif text-xl text-ivory group-hover:text-gold transition-colors">
                            {locale === "ru" ? c.ru : c.en}
                          </div>
                          <div className="text-xs text-ivory/55 mt-1 line-clamp-1">
                            {locale === "ru" ? c.introRu : c.introEn}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-[11px] text-ivory/50">
                            {count} · {t("cities.inCity")}
                          </span>
                          <ArrowRight className="w-4 h-4 text-gold transition-transform group-hover:translate-x-1" />
                        </div>
                      </Link>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
