import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import { ArrowLeft, Heart, MapPin, MessageCircle, Plane, Sparkles } from "lucide-react";
import { fetchPhotos, fetchProfile, fetchProfiles } from "@/lib/profiles";
import { AVAILABILITY_LABELS } from "@/lib/cities";
import { ProfileCard } from "@/components/site/ProfileCard";

export const Route = createFileRoute("/profiles/$id")({
  component: ProfileDetail,
});

function useFavorite(id: string) {
  const [fav, setFav] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const list: string[] = JSON.parse(localStorage.getItem("vh_favs") || "[]");
    setFav(list.includes(id));
  }, [id]);
  const toggle = () => {
    const list: string[] = JSON.parse(localStorage.getItem("vh_favs") || "[]");
    const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    localStorage.setItem("vh_favs", JSON.stringify(next));
    setFav(!fav);
  };
  return { fav, toggle };
}

function trackRecent(id: string) {
  if (typeof window === "undefined") return;
  const list: string[] = JSON.parse(localStorage.getItem("vh_recent") || "[]");
  const next = [id, ...list.filter((x) => x !== id)].slice(0, 8);
  localStorage.setItem("vh_recent", JSON.stringify(next));
}

function ProfileDetail() {
  const { id } = Route.useParams();
  const nav = useNavigate();
  const { fav, toggle } = useFavorite(id);

  const { data: profile, isLoading } = useQuery({ queryKey: ["profile", id], queryFn: () => fetchProfile(id) });
  const { data: photos } = useQuery({ queryKey: ["photos", id], queryFn: () => fetchPhotos(id) });
  const { data: similar } = useQuery({
    queryKey: ["similar", profile?.city],
    queryFn: () => fetchProfiles({ city: profile?.city, limit: 4 }),
    enabled: !!profile,
  });

  useEffect(() => { if (profile) trackRecent(profile.id); }, [profile]);

  if (isLoading) {
    return <div className="pt-40 container-luxe min-h-screen">Загрузка…</div>;
  }
  if (!profile) {
    return (
      <div className="pt-40 container-luxe min-h-screen text-center">
        <div className="serif text-4xl text-ivory mb-4">Анкета не найдена</div>
        <Link to="/profiles" className="text-gold gold-underline">← К каталогу</Link>
      </div>
    );
  }

  const av = AVAILABILITY_LABELS[profile.availability];
  const heroImg = profile.hero_image_url ?? photos?.[0]?.url ?? null;
  const gallery = photos && photos.length ? photos : (heroImg ? [{ id: "h", url: heroImg, profile_id: profile.id, sort_order: 0 }] : []);

  return (
    <>
      <section className="pt-28 md:pt-32 pb-16">
        <div className="container-luxe">
          <Link to="/profiles" className="inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.25em] text-ivory/60 hover:text-gold mb-8">
            <ArrowLeft className="w-3 h-3" /> К каталогу
          </Link>

          <div className="grid lg:grid-cols-12 gap-10 lg:gap-16">
            {/* Gallery */}
            <div className="lg:col-span-7">
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.8 }}
                className="aspect-[4/5] bg-card gold-border overflow-hidden relative"
              >
                {heroImg ? (
                  <img src={heroImg} alt={profile.first_name} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full grid place-items-center">
                    <span className="serif text-9xl text-gold/30">{profile.first_name[0]}</span>
                  </div>
                )}
              </motion.div>
              {gallery.length > 1 && (
                <div className="grid grid-cols-4 gap-3 mt-4">
                  {gallery.slice(0, 4).map((p) => (
                    <div key={p.id} className="aspect-square bg-card gold-border overflow-hidden">
                      <img src={p.url} alt="" className="w-full h-full object-cover hover-zoom" />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Info */}
            <div className="lg:col-span-5">
              <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.1 }}>
                <div className="flex items-center gap-3 mb-4">
                  <span className={`text-[10px] uppercase tracking-[0.25em] px-3 py-1 border ${av.tone} bg-onyx/60`}>
                    {av.label}
                  </span>
                  {profile.featured && (
                    <span className="text-[10px] uppercase tracking-[0.25em] px-3 py-1 bg-gold text-onyx">Featured</span>
                  )}
                </div>
                <h1 className="serif text-5xl md:text-6xl text-ivory leading-none">
                  {profile.first_name} <span className="text-ivory/50 text-3xl">{profile.age}</span>
                </h1>
                <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ivory/70">
                  <span className="inline-flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-gold" /> {profile.city}, {profile.country}</span>
                  {profile.travel_available && (
                    <span className="inline-flex items-center gap-1.5 text-gold/90"><Plane className="w-3.5 h-3.5" /> Готова к поездкам</span>
                  )}
                  {profile.height_cm && <span className="text-ivory/50">{profile.height_cm} см</span>}
                </div>

                <p className="mt-8 serif text-xl text-ivory/85 leading-snug italic">"{profile.short_intro}"</p>
                <p className="mt-6 text-ivory/65 leading-relaxed text-[15px]">{profile.bio}</p>

                <div className="mt-10 grid sm:grid-cols-2 gap-6">
                  <Field label="Языки">
                    <div className="flex flex-wrap gap-1.5">
                      {profile.languages.map((l) => (
                        <span key={l} className="text-xs px-2.5 py-1 gold-border text-ivory/80">{l}</span>
                      ))}
                    </div>
                  </Field>
                  <Field label="Интересы">
                    <div className="flex flex-wrap gap-1.5">
                      {profile.interests.map((l) => (
                        <span key={l} className="text-xs px-2.5 py-1 bg-card text-ivory/70">{l}</span>
                      ))}
                    </div>
                  </Field>
                </div>

                <div className="mt-12 flex gap-3">
                  <button
                    onClick={() => nav({ to: "/book/$profileId", params: { profileId: profile.id } })}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-6 py-4 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft transition-all shadow-gold-glow"
                  >
                    <Sparkles className="w-4 h-4" /> Пригласить
                  </button>
                  <Link
                    to="/contact"
                    className="px-6 py-4 gold-border text-ivory text-xs uppercase tracking-[0.25em] hover:bg-ivory/5 inline-flex items-center gap-2"
                  >
                    <MessageCircle className="w-4 h-4" /> <span className="hidden sm:inline">Консьерж</span>
                  </Link>
                  <button
                    onClick={toggle}
                    aria-label={fav ? "В избранном" : "Добавить в избранное"}
                    className={`w-14 h-14 grid place-items-center gold-border ${fav ? "text-rose-400 bg-rose-500/5" : "text-ivory/70 hover:text-gold"}`}
                  >
                    <Heart className="w-4 h-4" fill={fav ? "currentColor" : "none"} />
                  </button>
                </div>
              </motion.div>
            </div>
          </div>
        </div>
      </section>

      {/* Similar */}
      {similar && similar.filter(p => p.id !== profile.id).length > 0 && (
        <section className="py-24 bg-card/30">
          <div className="container-luxe">
            <h2 className="serif text-3xl md:text-4xl text-ivory mb-10">Похожие анкеты</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {similar.filter(p => p.id !== profile.id).slice(0, 4).map((p, i) => (
                <ProfileCard key={p.id} profile={p} index={i} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Sticky mobile CTA for booking */}
      <div className="md:hidden fixed bottom-16 inset-x-4 z-30">
        <button
          onClick={() => nav({ to: "/book/$profileId", params: { profileId: profile.id } })}
          className="w-full py-4 bg-gold text-onyx text-xs uppercase tracking-[0.25em] shadow-gold-glow"
        >
          Пригласить — {profile.first_name}
        </button>
      </div>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-[0.25em] text-gold mb-3">{label}</div>
      {children}
    </div>
  );
}
