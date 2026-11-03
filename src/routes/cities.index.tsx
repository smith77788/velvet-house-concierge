import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { liveCities } from "@/lib/live-cities";
import { ArrowUpRight } from "lucide-react";
import { COUNTRIES, cityIntro, cityName, countryName, type Country } from "@/lib/cities";
import { countByCity } from "@/lib/profiles";
import { useCatalog } from "@/lib/useCatalog";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { Reveal } from "@/components/site/Reveal";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";
import { useAppBack } from "@/lib/use-app-back";

export const Route = createFileRoute("/cities/")({
  head: ({ match }) =>
    seo({ ...SEO_COPY.cities, path: "/cities", locale: localeFromSearch(match.search) }),
  component: CitiesPage,
});

const pad = (n: number) => String(n).padStart(2, "0");

function CitiesPage() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const { profiles, isLoading, isError, refetch } = useCatalog();
  useAppBack(() => nav({ to: "/" }));
  const loading = isLoading && profiles.length === 0;
  // Only cities with profiles: an empty city page is a dead end for a guest.
  const shown = liveCities(profiles);
  const groups = (Object.keys(COUNTRIES) as Country[])
    .map((code) => ({
      code,
      name: countryName(code, locale),
      cities: shown.filter((c) => c.country === code),
    }))
    .filter((g) => g.cities.length > 0);

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-10 md:pb-14">
        <SectionTitle
          as="h1"
          size="xl"
          eyebrow={t("cities.eyebrow")}
          title={t("cities.title")}
          rule={false}
        >
          {t("cities.lede")}
        </SectionTitle>
        {/* Quick jump between countries */}
        <nav
          aria-label={t("cities.jump")}
          className="mt-8 flex flex-wrap gap-2 animate-fade-up delay-2"
        >
          {groups.map((g) => (
            <a
              key={g.code}
              href={`#country-${g.code.toLowerCase()}`}
              className="chip [--chip-h:2.75rem]"
            >
              {g.name}
              <span className="text-ink-muted tabular-nums">{g.cities.length}</span>
            </a>
          ))}
        </nav>
        {isError && profiles.length === 0 && (
          <div
            className="mt-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-y border-line py-4"
            role="alert"
          >
            <p className="text-[0.9375rem] text-ink-2">{t("error.desc")}</p>
            <button
              type="button"
              onClick={() => {
                haptic.tap();
                void refetch();
              }}
              className="btn-secondary btn-compact shrink-0"
            >
              {t("error.retry")}
            </button>
          </div>
        )}
      </section>

      <section className="container-page space-y-16 md:space-y-24">
        {groups.map((g) => (
          <div
            key={g.code}
            id={`country-${g.code.toLowerCase()}`}
            className="scroll-mt-24 grid md:grid-cols-12 gap-x-10"
          >
            <h2 className="md:col-span-3 meta text-ink-muted pb-4 md:pt-7 border-b border-line md:border-0">
              {g.name}
            </h2>
            <ul className="md:col-span-9 md:border-t border-line">
              {g.cities.map((c, i) => {
                const count = countByCity(profiles, c.slug);
                const name = cityName(c.slug, locale);
                return (
                  <Reveal
                    as="li"
                    key={c.slug}
                    delay={Math.min(i * 0.04, 0.16)}
                    className="border-b border-line"
                  >
                    <Link
                      to="/cities/$slug"
                      params={{ slug: c.slug }}
                      onClick={() => haptic.tap()}
                      className="group grid grid-cols-[2rem_minmax(0,1fr)_auto] md:grid-cols-[3rem_minmax(0,1fr)_auto] items-start gap-x-3 md:gap-x-6 py-7 md:py-9"
                    >
                      <span className="meta text-ink-muted pt-2.5" aria-hidden="true">
                        {pad(shown.indexOf(c) + 1)}
                      </span>
                      <span className="min-w-0">
                        <span className="block display-md text-ink transition-transform duration-700 ease-[var(--ease-editorial)] group-hover:translate-x-1.5 rtl:group-hover:-translate-x-1.5">
                          {name}
                        </span>
                        <span className="mt-3 block text-[0.9375rem] leading-relaxed text-ink-2 max-w-xl">
                          {cityIntro(c, locale)}
                        </span>
                        <span className="mt-4 flex flex-wrap gap-x-5 gap-y-1 meta text-ink-muted">
                          <span>{c.timezone}</span>
                          <span>
                            {t("cities.profilesCount")}{" "}
                            <span className="text-ink">{loading ? "—" : count}</span>
                          </span>
                        </span>
                      </span>
                      <ArrowUpRight
                        className="mt-2 w-5 h-5 text-ink-muted group-hover:text-ink transition-colors rtl:-scale-x-100"
                        strokeWidth={1.25}
                        aria-hidden="true"
                      />
                    </Link>
                  </Reveal>
                );
              })}
            </ul>
          </div>
        ))}
      </section>

      <section className="container-page mt-20 md:mt-28">
        <Reveal className="grid md:grid-cols-12 gap-6 md:gap-10 items-end py-10 md:py-14 border-y border-line">
          <p className="md:col-span-8 serif text-[1.5rem] md:text-[2rem] leading-[1.25] text-ink text-balance">
            {t("faq.a3")}
          </p>
          <div className="md:col-span-4 md:justify-self-end">
            <Link
              to="/contact"
              onClick={() => haptic.tap()}
              className="btn-primary w-full md:w-auto"
            >
              {t("cta.inquiry")}
            </Link>
          </div>
        </Reveal>
      </section>

      <MoreLinks />
    </>
  );
}
