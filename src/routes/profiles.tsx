import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { filterProfiles } from "@/lib/profiles";
import { useCatalog } from "@/lib/useCatalog";
import { ProfileCard } from "@/components/site/ProfileCard";
import { SectionTitle } from "@/components/site/SectionTitle";
import { CITIES, LANGUAGES } from "@/lib/cities";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { MoreLinks } from "@/components/site/MoreLinks";
import { haptic } from "@/lib/telegram";
import { seo } from "@/lib/site";

export const Route = createFileRoute("/profiles")({
  head: () =>
    seo({
      title: "Каталог анкет",
      description:
        "Актуальные анкеты сопровождения Velvet House. Поиск и фильтры по городу, языку и статусу — подберите вариант под ваш повод и формат встречи.",
      path: "/profiles",
    }),
  component: ProfilesPage,
});

function ProfilesPage() {
  const { t, locale } = useI18n();
  const [search, setSearch] = useState("");
  const [city, setCity] = useState("all");
  const [language, setLanguage] = useState("all");
  const [availability, setAvailability] = useState("all");
  const [travel, setTravel] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const { profiles: all, isLoading } = useCatalog();
  const profiles = useMemo(
    () => filterProfiles(all, { search, city, language, availability, travel }),
    [all, search, city, language, availability, travel],
  );

  const reset = () => {
    setSearch("");
    setCity("all");
    setLanguage("all");
    setAvailability("all");
    setTravel(false);
  };
  const activeFilters =
    [city, language, availability].filter((x) => x !== "all").length + (travel ? 1 : 0);

  return (
    <>
      <section className="pt-8 pb-4">
        <div className="container-luxe">
          <SectionTitle eyebrow={t("catalog.eyebrow")} title={t("catalog.title")}>
            {t("catalog.lede")}
          </SectionTitle>
        </div>
      </section>

      <section className="pb-6">
        <div className="container-luxe">
          <div className="flex gap-2.5 mb-4">
            <div className="flex-1 relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ivory/40" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("catalog.search")}
                aria-label={t("catalog.search")}
                className="w-full pl-10 pr-4 py-3 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold transition-colors"
              />
            </div>
            <button
              onClick={() => {
                setFiltersOpen((o) => !o);
                haptic.tap();
              }}
              className="px-4 gold-border text-ivory inline-flex items-center gap-2 text-xs uppercase tracking-[0.15em]"
              aria-expanded={filtersOpen}
              aria-label={t("catalog.filters")}
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              {activeFilters > 0 && (
                <span className="bg-gold text-onyx text-[10px] px-1.5 rounded-full">
                  {activeFilters}
                </span>
              )}
            </button>
          </div>

          <div className={`${filtersOpen ? "grid" : "hidden"} grid-cols-2 gap-2.5 mb-6`}>
            <Select
              value={city}
              onChange={setCity}
              label={t("common.city")}
              options={[
                { value: "all", label: t("catalog.filter.city") },
                ...CITIES.map((c) => ({ value: c.slug, label: locale === "ru" ? c.ru : c.en })),
              ]}
            />
            <Select
              value={language}
              onChange={setLanguage}
              label={t("common.language")}
              options={[
                { value: "all", label: t("catalog.filter.lang") },
                ...LANGUAGES.map((l) => ({ value: l, label: l })),
              ]}
            />
            <Select
              value={availability}
              onChange={setAvailability}
              label={t("catalog.filter.avail")}
              options={[
                { value: "all", label: t("catalog.filter.avail") },
                { value: "available", label: t("avail.available") },
                { value: "limited", label: t("avail.limited") },
                { value: "unavailable", label: t("avail.unavailable") },
              ]}
            />
            <label className="flex items-center justify-between gap-2 px-3.5 py-3 bg-card gold-border cursor-pointer">
              <span className="text-xs text-ivory/80">{t("common.travels")}</span>
              <input
                type="checkbox"
                checked={travel}
                onChange={(e) => setTravel(e.target.checked)}
                className="w-4 h-4 accent-gold"
              />
            </label>
            <button
              onClick={reset}
              className="col-span-2 px-4 py-2.5 text-xs uppercase tracking-[0.2em] text-ivory/60 hover:text-gold inline-flex items-center justify-center gap-2 gold-border"
            >
              <X className="w-3 h-3" /> {t("cta.reset")}
            </button>
          </div>

          {isLoading && profiles.length === 0 ? (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="aspect-[3/4] bg-card animate-pulse gold-border" />
              ))}
            </div>
          ) : profiles.length === 0 ? (
            <div className="py-16 text-center">
              <div className="serif text-2xl text-ivory mb-3">{t("catalog.empty.title")}</div>
              <p className="text-sm text-ivory/60 mb-6">{t("catalog.empty.lede")}</p>
              <button
                onClick={reset}
                className="px-6 py-3 gold-border text-gold text-xs uppercase tracking-[0.25em]"
              >
                {t("cta.reset")}
              </button>
            </div>
          ) : (
            <>
              <div className="text-[11px] text-ivory/50 mb-4 uppercase tracking-[0.18em]">
                {t("common.found")}: {profiles.length}
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
                {profiles.map((p, i) => (
                  <ProfileCard key={p.id} profile={p} index={i} />
                ))}
              </div>
            </>
          )}

          <p className="mt-8 text-[11px] leading-relaxed text-ivory/40">
            {t("catalog.placeholder.note")}
          </p>
        </div>
      </section>

      <MoreLinks />
    </>
  );
}

function Select({
  value,
  onChange,
  label,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full appearance-none px-3.5 py-3 pr-8 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold cursor-pointer"
        aria-label={label}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-gold text-xs">
        ▾
      </span>
    </div>
  );
}
