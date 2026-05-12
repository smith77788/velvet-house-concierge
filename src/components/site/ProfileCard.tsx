import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { MapPin, Plane } from "lucide-react";
import { AVAILABILITY_LABELS } from "@/lib/cities";
import type { ProfileRow } from "@/lib/profiles";

export function ProfileCard({ profile, index = 0 }: { profile: ProfileRow; index?: number }) {
  const av = AVAILABILITY_LABELS[profile.availability];
  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-50px" }}
      transition={{ duration: 0.7, delay: Math.min(index * 0.05, 0.4), ease: [0.22, 1, 0.36, 1] }}
      className="group relative"
    >
      <Link to="/profiles/$id" params={{ id: profile.id }} className="block">
        <div className="relative aspect-[3/4] overflow-hidden bg-card gold-border">
          {profile.hero_image_url ? (
            <img
              src={profile.hero_image_url}
              alt={profile.first_name}
              loading="lazy"
              className="w-full h-full object-cover hover-zoom"
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center bg-gradient-to-br from-card to-onyx">
              <div className="serif text-7xl text-gold/30">{profile.first_name[0]}</div>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-onyx via-onyx/30 to-transparent opacity-90" />

          <div className="absolute top-4 left-4 right-4 flex items-start justify-between gap-2">
            {profile.featured && (
              <span className="text-[9px] uppercase tracking-[0.25em] px-2.5 py-1 bg-gold text-onyx">
                Featured
              </span>
            )}
            <span className={`ml-auto text-[9px] uppercase tracking-[0.2em] px-2.5 py-1 border ${av.tone} bg-onyx/60 backdrop-blur`}>
              {av.label}
            </span>
          </div>

          <div className="absolute bottom-0 inset-x-0 p-5 md:p-6">
            <div className="flex items-end justify-between gap-3">
              <div>
                <h3 className="serif text-2xl md:text-3xl text-ivory leading-none">
                  {profile.first_name}
                  <span className="text-ivory/50 ml-2 text-xl">{profile.age}</span>
                </h3>
                <div className="mt-2 flex items-center gap-3 text-xs text-ivory/70">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3 h-3" /> {profile.city}
                  </span>
                  {profile.travel_available && (
                    <span className="inline-flex items-center gap-1.5 text-gold/80">
                      <Plane className="w-3 h-3" /> Путешествует
                    </span>
                  )}
                </div>
              </div>
            </div>
            <p className="mt-3 text-xs text-ivory/60 line-clamp-2 leading-relaxed">
              {profile.short_intro}
            </p>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between">
          <div className="text-[10px] uppercase tracking-[0.2em] text-ivory/50">
            {profile.languages.slice(0, 3).join(" · ")}
          </div>
          <span className="text-[10px] uppercase tracking-[0.25em] text-gold gold-underline">
            Открыть →
          </span>
        </div>
      </Link>
    </motion.div>
  );
}
