import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { useMemo } from "react";
import { filterProfiles, type ProfileRow } from "@/lib/profiles";
import { useCatalog } from "@/lib/useCatalog";
import { CITIES, cityName, countryName } from "@/lib/cities";
import {
  PortraitPlaceholder,
  ProfileCard,
  ProfileCardSkeleton,
} from "@/components/site/ProfileCard";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { Reveal } from "@/components/site/Reveal";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { haptic } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";
import { Reviews } from "@/components/site/Reviews";
import { photoSrc, photoSrcSet } from "@/lib/image";

export const Route = createFileRoute("/")({
  head: ({ match }) =>
    seo({ ...SEO_COPY.home, path: "/", locale: localeFromSearch(match.search) }),
  component: HomePage,
});

const pad = (n: number) => String(n).padStart(2, "0");

function HomePage() {
  const { t, locale } = useI18n();
  const { profiles, isLoading } = useCatalog();
  const loading = isLoading && profiles.length === 0;

  const featured = useMemo(() => {
    const f = filterProfiles(profiles, { featuredOnly: true, limit: 6 });
    return f.length ? f : filterProfiles(profiles, { limit: 6 });
  }, [profiles]);
  const cover = featured[0];
  // The desktop grid is three columns: show only complete rows so a lone card
  // never dangles at the end (the mobile rail still scrolls through all).
  const desktopFull = featured.length > 3 ? featured.length - (featured.length % 3) : featured.length;

  const why: { title: DictKey; desc: DictKey }[] = [
    { title: "home.why.1.title", desc: "home.why.1.desc" },
    { title: "home.why.2.title", desc: "home.why.2.desc" },
    { title: "home.why.3.title", desc: "home.why.3.desc" },
    { title: "home.why.4.title", desc: "home.why.4.desc" },
  ];
  const steps: DictKey[] = ["services.how.1", "services.how.2", "services.how.3"];

  return (
    <>
      {/* ------------------------------------------------------------------ */}
      {/* Hero                                                                */}
      {/* ------------------------------------------------------------------ */}
      <section className="container-page pt-8 md:pt-16 lg:pt-20 pb-16 md:pb-24">
        <div className="grid lg:grid-cols-12 gap-x-10 gap-y-12 items-end">
          {/* @container: the headline sizes itself to this column (see display-xl). */}
          <div className="@container lg:col-span-8">
            <p className="meta text-ink-muted animate-fade-up">{t("home.eyebrow")}</p>
            <h1 className="mt-6 md:mt-8 display-xl text-ink animate-fade-up delay-1">
              {t("home.h1a")}{" "}
              <em className="font-light text-gold-metal">{t("home.h1b")}</em>
            </h1>
            <div className="mt-8 md:mt-10 grid md:grid-cols-[minmax(0,26rem)_auto] gap-8 md:gap-12 items-end animate-fade-up delay-2">
              <p className="lede">{t("home.lede")}</p>
              <div className="flex flex-col sm:flex-row md:flex-col lg:flex-row gap-3 md:gap-5 sm:items-center md:items-start lg:items-center">
                <Link to="/profiles" onClick={() => haptic.tap()} className="btn-primary">
                  {t("cta.catalog")}
                  <ArrowRight className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} aria-hidden="true" />
                </Link>
                <Link
                  to="/contact"
                  onClick={() => haptic.tap()}
                  className="self-center sm:self-auto min-h-11 inline-flex items-center"
                >
                  <span className="link-line text-[0.9375rem] text-ink">{t("cta.inquiry")}</span>
                </Link>
              </div>
            </div>
          </div>

          {/* Cover portrait (desktop) */}
          <div className="hidden lg:block lg:col-span-4 animate-fade-in delay-3">
            {cover ? (
              <CoverPortrait profile={cover} />
            ) : (
              <div className="aspect-[3/4] skeleton-luxe" aria-hidden="true" />
            )}
          </div>
        </div>
      </section>

      <CityTicker />

      {/* ------------------------------------------------------------------ */}
      {/* 01 Featured                                                         */}
      {/* ------------------------------------------------------------------ */}
      <section className="pb-20 md:pb-32" aria-labelledby="featured-title">
        <div className="container-page">
          <div className="flex items-end justify-between gap-6 mb-8 md:mb-12">
            <div className="flex-1 min-w-0">
              <SectionTitle index="01" eyebrow={t("home.featured.eyebrow")} title={t("home.featured.title")} />
            </div>
            <Link
              to="/profiles"
              className="hidden sm:inline-flex shrink-0 min-h-11 items-center text-[0.9375rem] text-ink"
            >
              <span className="link-line">{t("cta.allCatalog")}</span>
            </Link>
          </div>
        </div>

        <div className="container-page">
          <div
            className="-mx-5 px-5 md:mx-0 md:px-0 flex gap-4 overflow-x-auto snap-x snap-mandatory scroll-px-5 no-scrollbar md:grid md:grid-cols-3 md:gap-x-8 md:gap-y-14 md:overflow-visible md:[&>*:nth-child(3n+2)]:mt-20"
            aria-busy={loading || undefined}
          >
            {loading
              ? Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="w-[72vw] max-w-[320px] md:w-auto md:max-w-none shrink-0 snap-start">
                    <ProfileCardSkeleton />
                  </div>
                ))
              : featured.map((p, i) => (
                  <div
                    key={p.id}
                    className={`w-[72vw] max-w-[320px] md:w-auto md:max-w-none shrink-0 snap-start ${
                      i >= desktopFull ? "md:hidden" : ""
                    }`}
                  >
                    <ProfileCard
                      profile={p}
                      index={i}
                      sizes="(min-width: 768px) 33vw, 72vw"
                    />
                  </div>
                ))}
          </div>
          <Link
            to="/profiles"
            onClick={() => haptic.tap()}
            className="sm:hidden mt-8 btn-secondary w-full"
          >
            {t("cta.allCatalog")}
          </Link>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 02 Approach                                                         */}
      {/* ------------------------------------------------------------------ */}
      <section className="pb-20 md:pb-32">
        <div className="container-page grid md:grid-cols-12 gap-x-10 gap-y-10">
          <div className="md:col-span-5">
            <div className="md:sticky md:top-28">
              <SectionTitle index="02" eyebrow={t("home.why.eyebrow")} title={t("home.why.title")}>
                {t("home.why.lede")}
              </SectionTitle>
            </div>
          </div>
          <ol className="md:col-span-7 md:col-start-6 lg:col-span-6 lg:col-start-7 border-t border-line">
            {why.map((item, i) => (
              <Reveal as="li" key={item.title} delay={i * 0.05} className="border-b border-line py-7 md:py-9 grid grid-cols-[2.5rem_minmax(0,1fr)] md:grid-cols-[4rem_minmax(0,1fr)] gap-x-4">
                <span className="numeral text-2xl md:text-3xl text-ink-muted leading-none pt-1">
                  {pad(i + 1)}
                </span>
                <div>
                  <h3 className="display-sm text-ink">{t(item.title)}</h3>
                  <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-ink-2 max-w-md">
                    {t(item.desc)}
                  </p>
                </div>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 03 Process                                                          */}
      {/* ------------------------------------------------------------------ */}
      <section className="py-20 md:py-28 bg-paper-2">
        <div className="container-page">
          <SectionTitle index="03" eyebrow={t("home.how.eyebrow")} title={t("services.how.title")} />
          <ol className="mt-12 md:mt-16 grid md:grid-cols-3 gap-x-10 gap-y-10">
            {steps.map((s, i) => (
              <Reveal as="li" key={s} delay={i * 0.08} className="border-t border-ink/80 pt-6">
                <span className="numeral text-[3.5rem] md:text-[4.5rem] leading-none text-ink">
                  {i + 1}
                </span>
                <p className="mt-5 text-[1.0625rem] leading-relaxed text-ink-2 max-w-xs">{t(s)}</p>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 04 Geography                                                        */}
      {/* ------------------------------------------------------------------ */}
      <section className="py-20 md:py-32">
        <div className="container-page">
          <SectionTitle index="04" eyebrow={t("home.geo.eyebrow")} title={t("home.geo.title")}>
            {t("home.geo.lede")}
          </SectionTitle>
          <ul className="mt-12 md:mt-16 grid md:grid-cols-2 md:gap-x-12 border-t border-line md:border-t-0">
            {CITIES.map((c, i) => (
              <li key={c.slug} className="md:border-t border-line">
                <Link
                  to="/cities/$slug"
                  params={{ slug: c.slug }}
                  onClick={() => haptic.tap()}
                  className="group grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 py-5 md:py-6 border-b border-line md:border-b-0"
                >
                  <span className="meta text-ink-muted">{pad(i + 1)}</span>
                  <span className="min-w-0">
                    <span className="block serif text-[1.75rem] md:text-[2.125rem] leading-[1.1] tracking-[-0.02em] text-ink transition-transform duration-700 ease-[var(--ease-editorial)] group-hover:translate-x-1.5 rtl:group-hover:-translate-x-1.5">
                      {cityName(c.slug, locale)}
                    </span>
                    <span className="mt-1 block meta text-ink-muted">
                      {countryName(c.country, locale)} · {c.timezone}
                    </span>
                  </span>
                  <ArrowUpRight
                    className="w-5 h-5 text-ink-muted group-hover:text-ink transition-colors rtl:-scale-x-100"
                    strokeWidth={1.25}
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <div className="pb-20 md:pb-32">
        <Reviews withProfile />
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Closing CTA                                                         */}
      {/* ------------------------------------------------------------------ */}
      <section className="container-page">
        <Reveal className="relative grain frame-inset [--frame-inset:0.75rem] md:[--frame-inset:1rem] bg-wine bg-[radial-gradient(80%_120%_at_100%_0%,rgb(209_166_94/0.14),transparent_60%),linear-gradient(135deg,var(--wine)_0%,var(--plum)_100%)] text-ink px-6 py-14 md:px-16 md:py-24 grid md:grid-cols-12 gap-8 items-end">
          <div className="md:col-span-8">
            <p className="meta text-brand">{t("home.cta.eyebrow")}</p>
            <h2 className="mt-5 display-md text-ink">{t("home.cta.title")}</h2>
            <p className="mt-5 text-[1.0625rem] leading-relaxed text-ink-2 max-w-lg">
              {t("home.cta.lede")}
            </p>
          </div>
          <div className="md:col-span-4 md:justify-self-end">
            <Link
              to="/contact"
              onClick={() => haptic.tap()}
              className="btn-primary w-full md:w-auto"
            >
              {t("cta.inquiry")}
              <ArrowRight className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} aria-hidden="true" />
            </Link>
          </div>
        </Reveal>
      </section>

      <MoreLinks />
    </>
  );
}

/** Large editorial cover portrait with caption, linking to the profile. */
function CoverPortrait({ profile }: { profile: ProfileRow }) {
  const { t, locale } = useI18n();
  return (
    <Link
      to="/profiles/$id"
      params={{ id: profile.id }}
      onClick={() => haptic.tap()}
      className="group block"
    >
      <figure>
        <div className="frame aspect-[3/4]">
          {profile.heroImageUrl ? (
            <img
              src={photoSrc(profile.heroImageUrl, 960)}
              srcSet={photoSrcSet(profile.heroImageUrl)}
              alt={profile.name}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              width={800}
              height={1067}
              sizes="(min-width: 1024px) 33vw, 42vw"
              className="absolute inset-0 w-full h-full object-cover img-zoom group-hover:scale-[1.03]"
            />
          ) : (
            <PortraitPlaceholder name={profile.name} size="lg" caption={t("profile.photoSoon")} />
          )}
        </div>
        <figcaption className="mt-3 flex items-baseline justify-between gap-4">
          <span className="serif text-xl text-ink">{profile.name}</span>
          <span className="meta text-ink-muted">{cityName(profile.citySlug, locale)}</span>
        </figcaption>
      </figure>
    </Link>
  );
}

/**
 * Slow band of city names between the hero and the catalogue — a quiet
 * signal of reach. Decorative: the cities are listed as links further down.
 */
function CityTicker() {
  const { locale } = useI18n();
  const names = CITIES.map((c) => cityName(c.slug, locale));
  const run = (copy: number) =>
    names.map((n, i) => (
      <span key={`${copy}-${i}`} className="flex items-center shrink-0">
        <span className="serif italic font-light text-[2rem] md:text-[2.75rem] leading-none text-ink/80 px-6 md:px-10 whitespace-nowrap">
          {n}
        </span>
        <span className="w-1.5 h-1.5 rotate-45 bg-brand/70 shrink-0" />
      </span>
    ));
  return (
    <div
      aria-hidden="true"
      dir="ltr"
      className="relative overflow-hidden border-y border-line py-6 md:py-8 mb-20 md:mb-28 [mask-image:linear-gradient(90deg,transparent,#000_12%,#000_88%,transparent)]"
    >
      <div className="marquee-track">
        {run(0)}
        {run(1)}
      </div>
    </div>
  );
}
