import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { getCity, CITIES, COUNTRIES } from "@/lib/cities";
import { filterProfiles } from "@/lib/profiles";
import { useCatalog } from "@/lib/useCatalog";
import { ProfileCard } from "@/components/site/ProfileCard";
import { useI18n } from "@/lib/i18n";
import { useBackButton, useMainButton, haptic } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/cities/$slug")({
  head: ({ params }) => {
    const city = getCity(params.slug);
    if (!city) return seo({ title: "Город", description: "", path: `/cities/${params.slug}` });
    return seo({
      title: `Сопровождение ${city.ruIn}`,
      description: city.introRu,
      path: `/cities/${city.slug}`,
    });
  },
  component: CityPage,
});

function CityPage() {
  const { slug } = Route.useParams();
  const nav = useNavigate();
  const { t, locale } = useI18n();
  const city = getCity(slug);

  useBackButton(() => nav({ to: "/cities" }));
  useMainButton(t("cta.inquiry"), () => {
    haptic.tap();
    nav({ to: "/contact" });
  });

  const { profiles: all } = useCatalog();
  const profiles = useMemo(() => filterProfiles(all, { city: slug }), [all, slug]);
  const others = CITIES.filter((c) => c.slug !== slug).slice(0, 6);

  if (!city) {
    return (
      <div className="pt-16 container-luxe text-center">
        <div className="serif text-3xl text-ivory mb-4">404</div>
        <Link to="/cities" className="text-gold gold-underline">
          ← {t("nav.cities")}
        </Link>
      </div>
    );
  }

  const name = locale === "ru" ? city.ru : city.en;
  const country = locale === "ru" ? COUNTRIES[city.country].ru : COUNTRIES[city.country].en;
  const intro = locale === "ru" ? city.introRu : city.introEn;

  return (
    <>
      <section className="pt-6 pb-8 noise relative overflow-hidden">
        <div className="absolute inset-0 gradient-onyx opacity-60" />
        <div className="relative container-luxe">
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
          >
            <div className="text-[10px] uppercase tracking-[0.3em] text-gold mb-3">
              {country} · {city.timezone}
            </div>
            <h1 className="serif text-4xl md:text-5xl text-ivory">{name}</h1>
            <p className="mt-4 text-ivory/70 leading-relaxed max-w-lg">{intro}</p>
            <Link
              to="/profiles"
              onClick={() => haptic.tap()}
              className="mt-6 inline-flex items-center gap-2 px-6 py-3 gold-border text-gold text-xs uppercase tracking-[0.2em] hover:bg-gold hover:text-onyx transition-colors"
            >
              {t("cities.viewProfiles")} <ArrowRight className="w-4 h-4" />
            </Link>
          </motion.div>
        </div>
      </section>

      <section className="pb-8">
        <div className="container-luxe">
          <h2 className="serif text-2xl text-ivory mb-5">
            {t("cities.inCity")} — {name}
          </h2>
          {profiles.length ? (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
              {profiles.map((p, i) => (
                <ProfileCard key={p.id} profile={p} index={i} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-ivory/55">{t("catalog.empty.lede")}</p>
          )}
        </div>
      </section>

      {/* Internal linking to other cities */}
      <section className="pb-10">
        <div className="container-luxe">
          <div className="text-[10px] uppercase tracking-[0.25em] text-gold mb-4">
            {t("cities.other")}
          </div>
          <div className="flex flex-wrap gap-2.5">
            {others.map((c) => (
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
    </>
  );
}
