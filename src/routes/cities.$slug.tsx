import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { liveCities } from "@/lib/live-cities";
import { useMemo } from "react";
import { ArrowRight, ArrowUpRight, Plus } from "lucide-react";
import { CityClock } from "@/components/site/CityClock";
import { getCity, cityIntro, cityName, countryName } from "@/lib/cities";
import { filterProfiles, travelReadyFrom } from "@/lib/profiles";
import { useCatalog } from "@/lib/useCatalog";
import { useProgressiveList } from "@/lib/progressive-list";
import { priceGuideShort, sortByPriceGuide } from "@/lib/price-guide";
import { ProfileCard, ProfileCardSkeleton } from "@/components/site/ProfileCard";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { Reveal } from "@/components/site/Reveal";
import { useI18n } from "@/lib/i18n";
import { useMainButton, haptic } from "@/lib/telegram";
import {
  LOCALE_REGISTRY,
  siteUrl,
  breadcrumbs,
  localeFromSearch,
  localeUrl,
  pick,
  seo,
} from "@/lib/site";
import { CITY_TITLE, CRUMB, SEO_COPY } from "@/lib/locales/seo";
import { CITY_FAQ_TITLE, cityFaq } from "@/lib/locales/city-faq";
import { useAppBack } from "@/lib/use-app-back";
import { cityShareImage } from "@/lib/share-image";
import { isEmptyCity } from "@/lib/empty-city";
import type { ProfileRow } from "@/lib/profiles";

const CITY_PRICE_LABEL: Record<string, string> = {
  ru: "Стоимость",
  en: "Prices",
  ar: "الأسعار",
};

const absoluteImage = (url?: string) =>
  !url ? undefined : /^https?:\/\//i.test(url) ? url : `${siteUrl()}${url}`;

export const Route = createFileRoute("/cities/$slug")({
  // Unknown city: a real 404 (not a 200 "soft 404") for search engines.
  loader: ({ params }) => {
    if (!getCity(params.slug)) throw notFound();
  },
  head: ({ params, match, matches }) => {
    const locale = localeFromSearch(match.search);
    const city = getCity(params.slug);
    if (!city)
      return seo({ ...SEO_COPY.cities, path: `/cities/${params.slug}`, locale, noindex: true });
    const path = `/cities/${city.slug}`;
    const catalog = (matches[0]?.loaderData as { catalog?: ProfileRow[] } | undefined)?.catalog;
    const title = {
      ru: CITY_TITLE.ru(city.ruIn),
      en: CITY_TITLE.en(city.en),
      ar: CITY_TITLE.ar(city.ar),
    };
    return seo({
      title,
      description: { ru: city.introRu, en: city.introEn, ar: city.introAr },
      path,
      locale,
      // No profile here yet: a search visitor would land on a dead end, so the
      // page stays out of the index (and out of the sitemap) until one appears.
      noindex: isEmptyCity(catalog, city.slug),
      image: absoluteImage(cityShareImage(catalog, city.slug)),
      jsonLd: [
        breadcrumbs(
          [
            [pick(CRUMB.home, locale), "/"],
            [pick(CRUMB.cities, locale), "/cities"],
            [cityName(city.slug, locale), path],
          ],
          locale,
        ),
        {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          inLanguage: LOCALE_REGISTRY[locale].htmlLang,
          mainEntity: cityFaq(city, locale).map(({ q, a }) => ({
            "@type": "Question",
            name: q,
            acceptedAnswer: { "@type": "Answer", text: a },
          })),
        },
        {
          "@context": "https://schema.org",
          "@type": "Service",
          name: pick(title, locale),
          description: cityIntro(city, locale),
          serviceType: pick(
            {
              ru: "Сопровождение и lifestyle-консьерж",
              en: "Companionship and lifestyle concierge",
              ar: "المرافقة وخدمة كونسيرج لأسلوب الحياة",
            },
            locale,
          ),
          provider: { "@id": `${siteUrl()}/#organization` },
          areaServed: {
            "@type": "City",
            name: cityName(city.slug, locale),
            containedInPlace: { "@type": "Country", name: countryName(city.country, locale) },
          },
          url: localeUrl(path, locale),
        },
      ],
    });
  },
  component: CityPage,
});

const pad = (n: number) => String(n).padStart(2, "0");

function CityPage() {
  const { slug } = Route.useParams();
  const nav = useNavigate();
  const { t, locale } = useI18n();
  const city = getCity(slug);

  useAppBack(() => nav({ to: "/cities" }));
  useMainButton(
    t("cta.inquiry"),
    () => {
      haptic.tap();
      nav({ to: "/contact", search: city ? { city: city.slug } : {} });
    },
    // An unknown city shows a 404, not a screen to send a request from.
    { visible: !!city },
  );

  const { profiles: all, isLoading, isError, refetch } = useCatalog();
  const loading = isLoading && all.length === 0;
  const profiles = useMemo(() => filterProfiles(all, { city: slug }), [all, slug]);
  const travellers = useMemo(() => travelReadyFrom(all, slug).slice(0, 4), [all, slug]);
  const shown = useProgressiveList(profiles.length, slug);
  // Other cities: only those with profiles, so the links never lead to an empty page.
  const others = liveCities(all).filter((c) => c.slug !== slug);

  if (!city) {
    return (
      <div className="container-narrow pt-20 pb-16 text-center">
        <p className="meta text-ink-muted">404</p>
        <h1 className="mt-4 display-md text-ink">{t("nav.cities")}</h1>
        <Link to="/cities" className="mt-8 btn-secondary">
          {t("cities.all")}
        </Link>
      </div>
    );
  }

  const name = cityName(city.slug, locale);
  const country = countryName(city.country, locale);
  const intro = cityIntro(city, locale);
  const heading = locale === "ru" ? `${t("cities.h1")} ${city.ruIn}` : `${t("cities.h1")} ${name}`;

  const cheapest = sortByPriceGuide(profiles)[0];
  const facts: { label: string; value: string }[] = [
    { label: t("cities.country"), value: country },
    { label: t("cities.timezone"), value: city.timezone },
    // The count only once there is something to count: "Profiles: 0" reads
    // as "nothing here, leave" to a guest from search.
    ...(!loading && profiles.length > 0
      ? [{ label: t("cities.profilesCount"), value: String(profiles.length) }]
      : []),
    // The lowest guide price in the city, once the agency has set guides.
    ...(cheapest?.priceGuide
      ? [
          {
            label: CITY_PRICE_LABEL[locale] ?? CITY_PRICE_LABEL.en,
            value: priceGuideShort(cheapest.priceGuide, locale),
          },
        ]
      : []),
  ];

  return (
    <>
      {/* Hero */}
      <section className="container-page pt-6 md:pt-14 pb-14 md:pb-20">
        <nav aria-label={t("profile.breadcrumbs")} className="mb-6 md:mb-10">
          <ol className="flex items-center gap-2 meta text-ink-muted">
            <li>
              <Link
                to="/cities"
                className="inline-flex items-center min-h-11 hover:text-ink transition-colors"
              >
                {t("nav.cities")}
              </Link>
            </li>
            <li className="inline-flex items-center gap-2">
              <span aria-hidden="true">/</span>
              <span aria-current="page" className="text-ink">
                {name}
              </span>
            </li>
          </ol>
        </nav>

        <div className="grid md:grid-cols-12 gap-x-10 gap-y-10 items-end">
          <div className="md:col-span-8">
            <p className="meta text-ink-muted animate-fade-up">
              {country} · {city.timezone}
            </p>
            <h1 className="mt-5 display-lg text-ink animate-fade-up delay-1">{heading}</h1>
            <p className="mt-7 lede max-w-xl animate-fade-up delay-2">{intro}</p>
            <CityClock
              timezone={city.timezone}
              place={locale === "ru" ? city.ruIn : name}
              className="mt-5"
            />
          </div>
          <dl className="md:col-span-4 border-t border-line animate-fade-up delay-3">
            {facts.map((f) => (
              <div
                key={f.label}
                className="flex items-baseline justify-between gap-6 py-3.5 border-b border-line"
              >
                <dt className="text-[13px] text-ink-muted">{f.label}</dt>
                <dd className="text-[0.9375rem] text-ink tabular-nums">{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Profiles in the city */}
      <section className="container-page" aria-labelledby="in-city">
        <div className="flex items-end justify-between gap-6 mb-8 md:mb-12">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 meta text-ink-muted mb-5">
              <span className="text-ink">01</span>
              <span aria-hidden="true">—</span>
              <span>{t("cities.inCity")}</span>
              <span className="h-px flex-1 bg-line" aria-hidden="true" />
            </div>
            <h2 id="in-city" className="display-md text-ink">
              {name}
            </h2>
          </div>
          {profiles.length > 0 && (
            <Link
              to="/profiles"
              search={{ city: city.slug }}
              onClick={() => haptic.tap()}
              className="hidden sm:inline-flex shrink-0 min-h-11 items-center text-[0.9375rem] text-ink"
            >
              <span className="link-line">{t("cities.openCatalog")}</span>
            </Link>
          )}
        </div>

        {loading ? (
          <div
            className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-4 md:gap-x-8 gap-y-5 md:gap-y-8"
            aria-busy="true"
          >
            {Array.from({ length: 4 }).map((_, i) => (
              <ProfileCardSkeleton key={i} />
            ))}
          </div>
        ) : isError && all.length === 0 ? (
          <div className="py-12 md:py-16 border-y border-line text-center" role="alert">
            <p className="meta text-ink-muted">{t("error.eyebrow")}</p>
            <h3 className="display-sm text-ink mt-3">{t("error.title")}</h3>
            <p className="mt-3 text-[0.9375rem] text-ink-2 max-w-sm mx-auto leading-relaxed">
              {t("error.desc")}
            </p>
            <button
              type="button"
              onClick={() => {
                haptic.tap();
                void refetch();
              }}
              className="btn-primary mt-8"
            >
              {t("error.retry")}
            </button>
          </div>
        ) : profiles.length ? (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-4 md:gap-x-8 gap-y-5 md:gap-y-8">
              {profiles.slice(0, shown.count).map((p, i) => (
                <ProfileCard key={p.id} profile={p} index={i} />
              ))}
            </div>
            {shown.hasMore && (
              <div ref={shown.sentinel} className="mt-8 flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    haptic.tap();
                    shown.more();
                  }}
                  className="btn-secondary"
                >
                  {t("catalog.more")}
                </button>
              </div>
            )}
          </>
        ) : (
          // No profile in this city: not a dead end but a personal match, with
          // one clear way forward (the request form, this city already chosen).
          <Reveal className="py-12 md:py-16 border-y border-line grid md:grid-cols-12 gap-6 items-end">
            <div className="md:col-span-8">
              <h3 className="serif text-[1.375rem] md:text-[1.75rem] leading-[1.3] text-ink text-balance">
                {t("cities.match.title")}
              </h3>
              <p className="mt-4 max-w-xl text-[0.9375rem] leading-relaxed text-ink-2">
                {t("cities.match.desc")}
              </p>
            </div>
            <div className="md:col-span-4 md:justify-self-end">
              <Link
                to="/contact"
                search={{ city: city.slug }}
                onClick={() => haptic.tap()}
                className="btn-primary w-full md:w-auto"
              >
                {t("cities.match.cta")}
                <ArrowRight
                  className="w-4 h-4 rtl:rotate-180"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </Link>
            </div>
          </Reveal>
        )}
      </section>

      {/* Travel-ready from other cities */}
      {!loading && travellers.length > 0 && (
        <section className="container-page mt-20 md:mt-28" aria-labelledby="travel-from">
          <div className="mb-8 md:mb-12">
            <div className="flex items-center gap-3 meta text-ink-muted mb-5">
              <span className="text-ink">02</span>
              <span aria-hidden="true">—</span>
              <span>{t("profile.travel")}</span>
              <span className="h-px flex-1 bg-line" aria-hidden="true" />
            </div>
            <h2
              id="travel-from"
              className="display-sm md:text-[2.25rem] md:leading-[1.08] text-ink max-w-2xl"
            >
              {t("cities.travelFrom")}
            </h2>
            <p className="mt-3 text-[0.9375rem] text-ink-muted">{t("cities.travelNote")}</p>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 md:gap-x-8 gap-y-5 md:gap-y-8">
            {travellers.map((p, i) => (
              <ProfileCard key={p.id} profile={p} index={i} />
            ))}
          </div>
        </section>
      )}

      {/* City FAQ: answers the usual doubts before a request (also FAQPage data) */}
      <section className="container-page mt-20 md:mt-28" aria-labelledby="city-faq">
        <SectionTitle
          index={travellers.length > 0 && !loading ? "03" : "02"}
          eyebrow={t("nav.faq")}
          title={CITY_FAQ_TITLE[locale]}
          id="city-faq"
        />
        <div className="mt-10 border-t border-line max-w-3xl">
          {cityFaq(city, locale).map(({ q, a }) => (
            <details key={q} className="group border-b border-line">
              <summary className="flex cursor-pointer list-none items-baseline justify-between gap-6 py-5 [&::-webkit-details-marker]:hidden">
                <h3 className="serif text-[1.25rem] md:text-[1.5rem] leading-[1.25] text-ink">
                  {q}
                </h3>
                <Plus
                  className="w-5 h-5 shrink-0 text-ink-muted transition-transform duration-300 group-open:rotate-45"
                  strokeWidth={1.25}
                  aria-hidden="true"
                />
              </summary>
              <p className="pb-6 -mt-1 max-w-2xl text-[0.9375rem] leading-relaxed text-ink-2">
                {a}
              </p>
            </details>
          ))}
        </div>
      </section>

      {/* Internal linking to other cities */}
      {others.length > 0 && (
        <section className="container-page mt-20 md:mt-28">
          <SectionTitle
            index={travellers.length > 0 && !loading ? "04" : "03"}
            eyebrow={t("cities.other")}
            title={t("cities.title")}
          />
          <ul className="mt-10 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-10 border-t border-line">
            {others.map((c) => (
              <li key={c.slug} className="border-b border-line">
                <Link
                  to="/cities/$slug"
                  params={{ slug: c.slug }}
                  onClick={() => haptic.tap()}
                  className="group flex items-center justify-between gap-4 py-5"
                >
                  <span className="flex items-baseline gap-3 min-w-0">
                    <span className="meta text-ink-muted">{pad(others.indexOf(c) + 1)}</span>
                    <span className="serif text-[1.5rem] leading-tight text-ink truncate">
                      {cityName(c.slug, locale)}
                    </span>
                  </span>
                  <ArrowUpRight
                    className="w-5 h-5 shrink-0 text-ink-muted group-hover:text-ink transition-colors rtl:-scale-x-100"
                    strokeWidth={1.25}
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <MoreLinks />
    </>
  );
}
