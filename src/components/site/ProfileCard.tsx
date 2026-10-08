import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { MapPin, Plane, Star } from "lucide-react";
import { AVAILABILITY_TONE, getCity } from "@/lib/cities";
import type { ProfileRow } from "@/lib/profiles";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";

export function ProfileCard({ profile, index = 0 }: { profile: ProfileRow; index?: number }) {
  const { t, locale } = useI18n();
  const tone = AVAILABILITY_TONE[profile.availability];
  const city = getCity(profile.citySlug);
  const cityName = city ? (locale === "ru" ? city.ru : city.en) : profile.citySlug;
  const availLabel = t(`avail.${profile.availability}` as const);

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.6, delay: Math.min(index * 0.05, 0.3), ease: [0.22, 1, 0.36, 1] }}
      className="group"
    >
      <Link
        to="/profiles/$id"
        params={{ id: profile.id }}
        onClick={() => haptic.tap()}
        className="block"
      >
        <div className="relative aspect-[3/4] overflow-hidden bg-card gold-border">
          {profile.heroImageUrl ? (
            <img
              src={profile.heroImageUrl}
              alt={profile.name}
              loading="lazy"
              className="w-full h-full object-cover hover-zoom"
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center bg-gradient-to-br from-card to-onyx">
              <span className="serif text-6xl text-gold/25">{profile.name[0]}</span>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-onyx via-onyx/25 to-transparent opacity-90" />

          <div className="absolute top-3 left-3 right-3 flex items-start justify-between gap-2">
            {profile.featured && (
              <span
                className="inline-flex items-center gap-1 text-[9px] uppercase tracking-[0.22em] px-2.5 py-1 bg-gold text-onyx"
                aria-label={t("home.featured.eyebrow")}
              >
                <Star className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
              </span>
            )}
            <span
              className={`ml-auto text-[9px] uppercase tracking-[0.18em] px-2.5 py-1 border ${tone} bg-onyx/60 backdrop-blur`}
            >
              {availLabel}
            </span>
          </div>

          <div className="absolute bottom-0 inset-x-0 p-4">
            <h3 className="serif text-2xl text-ivory leading-none">
              {profile.name}
              <span className="text-ivory/50 ml-2 text-lg">{profile.age}</span>
            </h3>
            <div className="mt-2 flex items-center gap-3 text-[11px] text-ivory/70">
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3 h-3" /> {cityName}
              </span>
              {profile.travelAvailable && (
                <span className="inline-flex items-center gap-1 text-gold/80">
                  <Plane className="w-3 h-3" /> {t("common.travels")}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-[0.18em] text-ivory/50">
            {profile.languages.slice(0, 3).join(" · ")}
          </span>
          <span className="text-[10px] uppercase tracking-[0.22em] text-gold gold-underline">
            {t("cta.viewProfile")} →
          </span>
        </div>
      </Link>
    </motion.div>
  );
}
