import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { fetchProfiles } from "@/lib/profiles";
import { ProfileCard } from "@/components/site/ProfileCard";
import { SectionTitle } from "@/components/site/SectionTitle";
import { LANGUAGES, NL_CITIES, AVAILABILITY_LABELS } from "@/lib/cities";

export const Route = createFileRoute("/profiles")({
  head: () => ({
    meta: [
      { title: "Каталог анкет — Velvet House" },
      { name: "description", content: "Премиальные компаньонки в Амстердаме, Гааге, Роттердаме и других городах Европы. Фильтры по городу, языку и доступности." },
      { property: "og:title", content: "Каталог анкет — Velvet House" },
    ],
  }),
  component: ProfilesPage,
});

function ProfilesPage() {
  const [search, setSearch] = useState("");
  const [city, setCity] = useState("all");
  const [language, setLanguage] = useState("all");
  const [availability, setAvailability] = useState("all");
  const [travel, setTravel] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const { data: profiles, isLoading } = useQuery({
    queryKey: ["profiles", { search, city, language, availability, travel }],
    queryFn: () => fetchProfiles({ search, city, language, availability, travel }),
  });

  const reset = () => {
    setSearch(""); setCity("all"); setLanguage("all"); setAvailability("all"); setTravel(false);
  };

  const activeFilters = [city, language, availability].filter((x) => x !== "all").length + (travel ? 1 : 0);

  return (
    <>
      <section className="pt-32 md:pt-40 pb-12 md:pb-16">
        <div className="container-luxe">
          <SectionTitle eyebrow="Catalogue" title="Каталог анкет.">
            Каждая анкета прошла личное интервью и проверку. Используйте фильтры,
            чтобы найти спутницу под ваше мероприятие или поездку.
          </SectionTitle>
        </div>
      </section>

      <section className="pb-24">
        <div className="container-luxe">
          {/* Search bar + filter toggle */}
          <div className="flex gap-3 mb-6">
            <div className="flex-1 relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-ivory/40" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск по имени…"
                className="w-full pl-11 pr-4 py-3.5 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold transition-colors"
              />
            </div>
            <button
              onClick={() => setFiltersOpen((o) => !o)}
              className="md:hidden px-4 gold-border text-ivory inline-flex items-center gap-2 text-xs uppercase tracking-[0.2em]"
            >
              <SlidersHorizontal className="w-4 h-4" />
              {activeFilters > 0 && (
                <span className="bg-gold text-onyx text-[10px] px-1.5 rounded-full">{activeFilters}</span>
              )}
            </button>
          </div>

          {/* Filters */}
          <div className={`${filtersOpen ? "grid" : "hidden md:grid"} grid-cols-2 md:grid-cols-5 gap-3 mb-10`}>
            <Select value={city} onChange={setCity} label="Город" options={[{value:"all",label:"Все города"}, ...NL_CITIES.map(c=>({value:c,label:c}))]} />
            <Select value={language} onChange={setLanguage} label="Язык" options={[{value:"all",label:"Любой язык"}, ...LANGUAGES.map(l=>({value:l,label:l}))]} />
            <Select value={availability} onChange={setAvailability} label="Доступность" options={[{value:"all",label:"Любая"},...Object.entries(AVAILABILITY_LABELS).map(([v,o])=>({value:v,label:o.label}))]} />
            <label className="flex items-center justify-between gap-2 px-4 py-3.5 bg-card gold-border cursor-pointer">
              <span className="text-xs text-ivory/80">Путешествует</span>
              <input
                type="checkbox"
                checked={travel}
                onChange={(e) => setTravel(e.target.checked)}
                className="w-4 h-4 accent-gold"
              />
            </label>
            <button
              onClick={reset}
              className="px-4 py-3.5 text-xs uppercase tracking-[0.2em] text-ivory/60 hover:text-gold inline-flex items-center justify-center gap-2 gold-border"
            >
              <X className="w-3 h-3" /> Сбросить
            </button>
          </div>

          {/* Results */}
          {isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 md:gap-8">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="aspect-[3/4] bg-card animate-pulse gold-border" />
              ))}
            </div>
          ) : !profiles?.length ? (
            <div className="py-24 text-center">
              <div className="serif text-3xl text-ivory mb-3">Ничего не найдено</div>
              <p className="text-sm text-ivory/60 mb-6">Попробуйте изменить фильтры или связаться с консьержем.</p>
              <button onClick={reset} className="px-6 py-3 gold-border text-gold text-xs uppercase tracking-[0.25em]">
                Сбросить фильтры
              </button>
            </div>
          ) : (
            <>
              <div className="text-xs text-ivory/50 mb-6 uppercase tracking-[0.2em]">
                Найдено: {profiles.length}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 md:gap-8">
                {profiles.map((p, i) => <ProfileCard key={p.id} profile={p} index={i} />)}
              </div>
            </>
          )}
        </div>
      </section>
    </>
  );
}

function Select({ value, onChange, label, options }: {
  value: string; onChange: (v: string) => void; label: string;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full appearance-none px-4 py-3.5 pr-9 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold cursor-pointer"
        aria-label={label}
      >
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-gold text-xs">▾</span>
    </div>
  );
}
