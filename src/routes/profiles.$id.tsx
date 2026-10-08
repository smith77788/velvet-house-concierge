import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { MapPin, Plane, Ruler, Star } from "lucide-react";
import { useMemo } from "react";
import { getProfile, filterProfiles } from "@/lib/profiles";
import { useCatalog } from "@/lib/useCatalog";
import { AVAILABILITY_TONE, getCity, COUNTRIES } from "@/lib/cities";
import { ProfileCard } from "@/components/site/ProfileCard";
import { useI18n } from "@/lib/i18n";
import { useBackButton, useMainButton, haptic } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/profiles/$id")({
  head: ({ params }) =>
    seo({
      title: "Анкета сопровождения",
      description:
        "Анкета сопровождения Velvet House. Условия и стоимость — по запросу у консьержа. Сервис доступен только совершеннолетним (18+).",
      path: `/profiles/${params.id}`,
    }),
  component: ProfileDetail,
});

function ProfileDetail() {
  const { id } = Route.useParams();
  const nav = useNavigate();
  const { t, locale } = useI18n();
  const { profiles } = useCatalog();
  const profile = getProfile(profiles, id);

  useBackButton(() => nav({ to: "/profiles" }));
  useMainButton(
    t("cta.invite"),
    () => {
      haptic.tap();
      if (profile) nav({ to: "/book/$profileId", params: { profileId: profile.id } });
    },
    { visible: !!profile },
  );

  const similar = useMemo(
    () =>
      profile
        ? filterProfiles(profiles, { city: profile.citySlug })
            .filter((p) => p.id !== profile.id)
            .slice(0, 4)
        : [],
    [profiles, profile],
  );

  if (!profile) {
    return (
      <div className="pt-16 container-luxe text-center">
        <div className="serif text-3xl text-ivory mb-4">{t("profile.notFound")}</div>
        <Link to="/profiles" className="text-gold gold-underline">
          ← {t("profile.toCatalog")}
        </Link>
      </div>
    );
  }

  const tone = AVAILABILITY_TONE[profile.availability];
  const city = getCity(profile.citySlug);
  const cityName = city ? (locale === "ru" ? city.ru : city.en) : profile.citySlug;
  const countryName = city
    ? locale === "ru"
      ? COUNTRIES[city.country].ru
      : COUNTRIES[city.country].en
    : "";

  return (
    <>
      <section className="pt-4 pb-10">
        <div className="container-luxe">
          {/* Image */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="aspect-[4/5] bg-card gold-border overflow-hidden relative"
          >
            {profile.heroImageUrl ? (
              <img
                src={profile.heroImageUrl}
                alt={profile.name}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full grid place-items-center bg-gradient-to-br from-card to-onyx">
                <span className="serif text-8xl text-gold/25">{profile.name[0]}</span>
              </div>
            )}
            <div className="absolute top-3 left-3 flex gap-2">
              <span
                className={`text-[10px] uppercase tracking-[0.2em] px-3 py-1 border ${tone} bg-onyx/60 backdrop-blur`}
              >
                {t(`avail.${profile.availability}` as const)}
              </span>
              {profile.featured && (
                <span
                  className="inline-flex items-center px-3 py-1 bg-gold text-onyx"
                  aria-label={t("home.featured.eyebrow")}
                >
                  <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                </span>
              )}
            </div>
          </motion.div>

          {/* Gallery */}
          {profile.gallery.length > 1 && (
            <div className="grid grid-cols-4 gap-2 mt-2">
              {profile.gallery.slice(1, 5).map((src, i) => (
                <div key={i} className="aspect-square bg-card gold-border overflow-hidden">
                  <img src={src} alt="" loading="lazy" className="w-full h-full object-cover hover-zoom" />
                </div>
              ))}
            </div>
          )}

          {/* Info */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.08 }}
            className="mt-6"
          >
            <h1 className="serif text-4xl text-ivory leading-none">
              {profile.name} <span className="text-ivory/50 text-2xl">{profile.age}</span>
            </h1>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ivory/70">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-gold" /> {cityName}
                {countryName ? `, ${countryName}` : ""}
              </span>
              {profile.travelAvailable && (
                <span className="inline-flex items-center gap-1.5 text-gold/90">
                  <Plane className="w-3.5 h-3.5" /> {t("common.travels")}
                </span>
              )}
              {profile.heightCm && (
                <span className="inline-flex items-center gap-1.5 text-ivory/50">
                  <Ruler className="w-3.5 h-3.5" /> {profile.heightCm} {locale === "ru" ? "см" : "cm"}
                </span>
              )}
            </div>

            {profile.shortIntro && (
              <p className="mt-6 serif text-lg text-ivory/85 leading-snug italic">
                «{profile.shortIntro}»
              </p>
            )}

            <div className="mt-6">
              <div className="text-[10px] uppercase tracking-[0.25em] text-gold mb-2">
                {t("profile.about")}
              </div>
              <p className="text-ivory/65 leading-relaxed text-[15px]">{profile.bio}</p>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-5">
              <div>
                <div className="text-[10px] uppercase tracking-[0.25em] text-gold mb-2.5">
                  {t("common.language")}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {profile.languages.map((l) => (
                    <span key={l} className="text-xs px-2.5 py-1 gold-border text-ivory/80">
                      {l}
                    </span>
                  ))}
                </div>
              </div>
              {profile.interests.length > 0 && (
                <div>
                  <div className="text-[10px] uppercase tracking-[0.25em] text-gold mb-2.5">
                    {t("profile.interests")}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {profile.interests.map((l) => (
                      <span key={l} className="text-xs px-2.5 py-1 bg-card text-ivory/70">
                        {l}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <p className="mt-6 text-[11px] text-ivory/40">{t("profile.priceNote")}</p>

            {/* Fallback CTA (browsers without Telegram MainButton) */}
            <button
              onClick={() => nav({ to: "/book/$profileId", params: { profileId: profile.id } })}
              className="mt-6 w-full py-4 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft transition-colors shadow-gold-glow"
            >
              {t("cta.invite")} — {profile.name}
            </button>
          </motion.div>
        </div>
      </section>

      {similar.length > 0 && (
        <section className="py-10 bg-card/30">
          <div className="container-luxe">
            <h2 className="serif text-2xl text-ivory mb-6">{t("profile.similar")}</h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {similar.map((p, i) => (
                <ProfileCard key={p.id} profile={p} index={i} />
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  );
}
