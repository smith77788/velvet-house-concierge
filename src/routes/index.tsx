import { createFileRoute, Link } from "@tanstack/react-router";
import { plainBrandName } from "@/lib/brand-name";
import {
  ArrowRight,
  ArrowUpRight,
  Clock3,
  Gem,
  GalleryHorizontal,
  KeyRound,
  Layers,
  LayoutGrid,
  MapPin,
  MessageCircle,
  Mic,
  ShieldCheck,
  Sparkles,
  Video,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useCatalog } from "@/lib/useCatalog";
import { DraftResume } from "@/components/site/DraftResume";
import { filterProfiles, type ProfileRow } from "@/lib/profiles";
import { CITIES, cityName, countryName } from "@/lib/cities";
import { useI18n } from "@/lib/i18n";
import { useReplyPromise } from "@/lib/useReplyPromise";
import { getTelegramUser, haptic } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";
import { FavoriteButton } from "@/components/site/ProfileActions";
import { LanguageSwitcher } from "@/components/site/LanguageSwitcher";
import { MoreLinks } from "@/components/site/MoreLinks";
import { PortraitPlaceholder } from "@/components/site/ProfileCard";
import { useBotLink } from "@/components/site/use-bot-link";
import { BrandLockup, BrandMark } from "@/components/site/BrandMark";
import { fadeIn, photoSrc, photoSrcSet } from "@/lib/image";
import { useFavorites } from "@/lib/favorites";
import { clearRecent, useRecent } from "@/lib/recent";
import {
  hasRecommendationSignals,
  rankProfiles,
  type RecommendationContext,
} from "@/lib/recommendations";
import { useMemberProfile } from "@/lib/useMemberProfile";
import { profileCitySlugs, profileMatchesCity } from "@/lib/profile-locations";
import { useViewPref } from "@/lib/useViewPref";
import { HomeCommandCenter, getHomeCommandModel } from "@/components/site/HomeCommandCenter";
import { publicTrustLabel } from "@/lib/trust-policy";
import { checksCopy, videoFresh } from "@/lib/profile-checks";
import { useConciergeStatus } from "@/lib/useConciergeStatus";

const HOME_VIEWS = ["grid", "rail"] as const;

export const Route = createFileRoute("/")({
  head: ({ match }) => seo({ ...SEO_COPY.home, path: "/", locale: localeFromSearch(match.search) }),
  component: HomePage,
});

function MiniProfileCard({ profile, index }: { profile: ProfileRow; index: number }) {
  const { locale, t } = useI18n();
  const city = profileCitySlugs(profile)
    .map((slug) => cityName(slug, locale))
    .join(" · ");
  return (
    <article className="mini-profile-card">
      <Link
        to="/profiles/$id"
        params={{ id: profile.id }}
        onClick={() => haptic.tap()}
        className="mini-profile-link"
      >
        <div className="mini-profile-image">
          {profile.heroImageUrl ? (
            <img
              src={photoSrc(profile.heroImageUrl, 480)}
              srcSet={photoSrcSet(profile.heroImageUrl)}
              alt=""
              loading={index === 0 ? "eager" : "lazy"}
              fetchPriority={index === 0 ? "high" : "auto"}
              decoding="async"
              sizes="(min-width: 1024px) 280px, (min-width: 640px) 33vw, 50vw"
              width={360}
              height={480}
              {...fadeIn}
            />
          ) : (
            <PortraitPlaceholder name={profile.name} size="card" />
          )}
          {profile.top && <span className="mini-profile-top">{t("home.featured.eyebrow")}</span>}
        </div>
        <div className="mini-profile-copy">
          <div className="mini-profile-name-row">
            <strong>{profile.name}</strong>
            <span className="sr-only">, </span>
            <span>{profile.age}</span>
          </div>
          <span className="mini-profile-meta">
            <MapPin aria-hidden="true" />
            {city}
          </span>
          <span className="mini-profile-status">
            <i className={`status-${profile.availability}`} />
            {t(`avail.${profile.availability}` as const)}
          </span>
          {(profile.trustStatus !== "unverified" || videoFresh(profile.checks?.videoAt)) && (
            <span className="mini-profile-proof" aria-label={checksCopy(locale).title}>
              {profile.trustStatus !== "unverified" && (
                <span
                  className="mini-profile-proof-item"
                  title={publicTrustLabel(profile.trustStatus, profile.trustRole, locale)}
                  aria-label={publicTrustLabel(profile.trustStatus, profile.trustRole, locale)}
                >
                  <ShieldCheck aria-hidden="true" />
                </span>
              )}
              {videoFresh(profile.checks?.videoAt) && (
                <span
                  className="mini-profile-proof-item"
                  title={checksCopy(locale).videoToday}
                  aria-label={checksCopy(locale).videoToday}
                >
                  <Video aria-hidden="true" />
                  <span>{checksCopy(locale).card}</span>
                </span>
              )}
            </span>
          )}
        </div>
      </Link>
      <FavoriteButton id={profile.id} variant="overlay" className="mini-profile-favorite" />
    </article>
  );
}

/** A small round portrait with the name: one step back to a profile seen before. */
function RecentChip({ profile }: { profile: ProfileRow }) {
  return (
    <li>
      <Link
        to="/profiles/$id"
        params={{ id: profile.id }}
        onClick={() => haptic.tap()}
        className="recent-chip"
      >
        <span className="recent-chip-photo">
          {profile.heroImageUrl ? (
            <img
              src={photoSrc(profile.heroImageUrl, 480)}
              alt=""
              loading="lazy"
              decoding="async"
              width={120}
              height={120}
              {...fadeIn}
            />
          ) : (
            <PortraitPlaceholder name={profile.name} size="sm" />
          )}
          <i className={`status-${profile.availability}`} aria-hidden="true" />
        </span>
        <span className="recent-chip-name">
          {profile.name}
          <span className="sr-only">, </span>
          <span className="recent-chip-age">{profile.age}</span>
        </span>
      </Link>
    </li>
  );
}

const PROFILE_COUNT_KEYS = {
  one: "catalog.results.one",
  few: "catalog.results.few",
  many: "catalog.results.many",
  other: "catalog.results.other",
} as const;

/** «1 анкета / 3 анкеты / 12 анкет» in the visitor's language. */
function profileCountKey(n: number, locale: string) {
  let cat = "other";
  try {
    cat = new Intl.PluralRules(locale).select(n);
  } catch {
    /* very old engines */
  }
  return PROFILE_COUNT_KEYS[cat as keyof typeof PROFILE_COUNT_KEYS] ?? PROFILE_COUNT_KEYS.other;
}

type CityCardModel = {
  slug: string;
  country: string;
  count: number;
  free: number;
  cover?: ProfileRow;
};

/**
 * A city as a photo card: one tap opens the catalogue already filtered to it,
 * so a first-time guest reaches real profiles without hunting for filters.
 */
function CityCard({ city, index }: { city: CityCardModel; index: number }) {
  const { t, locale } = useI18n();
  const name = cityName(city.slug, locale);
  return (
    <li>
      <Link
        to="/profiles"
        search={{ city: city.slug }}
        onClick={() => haptic.tap()}
        className="home-city-card"
      >
        {city.cover?.heroImageUrl ? (
          <img
            src={photoSrc(city.cover.heroImageUrl, 480)}
            alt=""
            loading={index < 2 ? "eager" : "lazy"}
            decoding="async"
            width={360}
            height={480}
            {...fadeIn}
          />
        ) : (
          <span className="home-city-monogram" aria-hidden="true">
            {name.slice(0, 1)}
          </span>
        )}
        <span className="home-city-shade" aria-hidden="true" />
        <span className="home-city-copy">
          <small>{countryName(city.country, locale)}</small>
          <strong>{name}</strong>
          <span className="home-city-count">
            {city.count} {t(profileCountKey(city.count, locale))}
            {city.free > 0 && (
              <span className="home-city-free">
                <i aria-hidden="true" />
                {city.free} {t(city.free === 1 ? "app.cities.freeOne" : "app.cities.free")}
              </span>
            )}
          </span>
        </span>
        <ArrowUpRight className="home-city-arrow" aria-hidden="true" />
      </Link>
    </li>
  );
}

function HomePage() {
  const { t, locale, brand } = useI18n();
  const concierge = useConciergeStatus();
  const replyPromise = useReplyPromise();
  const openBot = useBotLink();
  const { profiles, isLoading, isError, refetch } = useCatalog();
  const favorites = useFavorites();
  const recentIds = useRecent();
  const recent = useMemo(
    () =>
      recentIds
        .map((id) => profiles.find((p) => p.id === id))
        .filter((p): p is ProfileRow => !!p)
        .slice(0, 10),
    [recentIds, profiles],
  );
  const member = useMemberProfile();
  // Telegram user only after mount: SSR has none, and greeting by name in the
  // first client render breaks hydration inside the Mini App.
  const [user, setUser] = useState<ReturnType<typeof getTelegramUser>>();
  useEffect(() => setUser(getTelegramUser()), []);
  const signedMember = member.data?.signedIn ? member.data : undefined;
  const favoriteProfiles = useMemo(
    () =>
      profiles.filter((profile) =>
        [...favorites.ids, ...(signedMember?.client.favorites ?? [])].includes(profile.id),
      ),
    [favorites.ids, profiles, signedMember?.client.favorites],
  );
  const recommendationContext = useMemo<RecommendationContext>(
    () => ({
      city: signedMember?.client.city,
      locale: signedMember?.client.locale ?? locale,
      about: signedMember?.client.about,
      favoriteProfiles,
      history: signedMember?.leads.map((lead) => ({
        profileName: lead.profile_name,
        city: lead.city,
      })),
    }),
    [favoriteProfiles, locale, signedMember?.client, signedMember?.leads],
  );
  const personalized = hasRecommendationSignals(recommendationContext);
  const featured = useMemo(() => {
    if (personalized) {
      return rankProfiles(profiles, recommendationContext)
        .slice(0, 6)
        .map((item) => item.profile);
    }
    // Featured first, topped up from the catalogue: one or three featured
    // profiles must not leave the two-column grid with a lone card and a gap.
    const picked = filterProfiles(profiles, { featuredOnly: true, limit: 6 });
    if (picked.length >= 4) return picked;
    const ids = new Set(picked.map((profile) => profile.id));
    return [
      ...picked,
      ...filterProfiles(profiles, { limit: 12 }).filter((profile) => !ids.has(profile.id)),
    ].slice(0, 6);
  }, [profiles, personalized, recommendationContext]);
  const liveCityList = useMemo(
    () =>
      CITIES.filter((city) => profiles.some((profile) => profileMatchesCity(profile, city.slug))),
    [profiles],
  );
  const visibleProfiles = useMemo(
    () => profiles.filter((profile) => profile.status !== "draft"),
    [profiles],
  );
  // Each city gets its own cover: a profile who works in two cities is the
  // face of only one, so the row never shows the same portrait twice.
  const cityCards = useMemo<CityCardModel[]>(() => {
    const used = new Set<string>();
    return liveCityList
      .map((city) => {
        const inCity = visibleProfiles.filter((profile) => profileMatchesCity(profile, city.slug));
        const withPhoto = inCity
          .filter((profile) => profile.heroImageUrl)
          .sort((a, b) => Number(!!b.top) - Number(!!a.top));
        const cover = withPhoto.find((profile) => !used.has(profile.id)) ?? withPhoto[0];
        if (cover) used.add(cover.id);
        return {
          slug: city.slug,
          country: city.country,
          count: inCity.length,
          free: inCity.filter((profile) => profile.availability === "available").length,
          cover,
        };
      })
      .filter((city) => city.count > 0)
      .sort((a, b) => b.count - a.count);
  }, [visibleProfiles, liveCityList]);
  // «Россия · ОАЭ» only while both have profiles: the countries actually on offer.
  const liveCountries = [...new Set(liveCityList.map((city) => city.country))]
    .map((code) => countryName(code, locale))
    .join(" · ");
  const loading = isLoading && profiles.length === 0;
  // Recommended profiles: a two-column grid by default, or the swipe rail.
  const [homeView, setHomeView] = useViewPref("vh_home_view", "grid", HOME_VIEWS);
  const shown =
    homeView === "grid"
      ? featured.slice(
          0,
          featured.length > 2 ? featured.length - (featured.length % 2) : featured.length,
        )
      : featured.slice(0, 5);

  const commandMode = getHomeCommandModel({
    signedIn: !!signedMember,
    leads: signedMember?.leads ?? [],
    favoriteCount: favoriteProfiles.length,
    city: signedMember?.client.city,
    pendingReplies: signedMember?.pendingReplies ?? 0,
  }).mode;

  return (
    <div className="app-page app-home-page">
      <DraftResume profiles={profiles} />
      <section className="app-welcome-row">
        <div>
          <span className="app-eyebrow">{t("home.eyebrow")}</span>
          <h1>
            {user?.first_name
              ? `${t("app.greeting")}, ${user.first_name}.`
              : `${t("app.greeting")}.`}
          </h1>
          {/* Owner-edited copy can be blanked to a stray mark; show it only
              when it carries actual words. */}
          {/\p{L}/u.test(t("home.lede")) && <p>{t("home.lede")}</p>}
        </div>
        <div className="app-membership-pill">
          <Sparkles aria-hidden="true" />
          <span>{t("app.member")}</span>
        </div>
      </section>

      <section className="app-hero-card app-concierge-card" aria-labelledby="concierge-title">
        <div className="app-hero-top">
          <span>
            {plainBrandName(brand.name)} · {t("app.hero.concierge")}
          </span>
          <span className="app-live-mark" data-off={concierge.open ? undefined : ""}>
            <i /> {concierge.label}
          </span>
        </div>
        {/* One concierge surface: a first visit sees the brief, a member
            with requests sees their desk (status, replies, next step) in the
            same card with the same crest, never two panels saying the same. */}
        {commandMode === "start" ? (
          <>
            <div className="app-hero-copy">
              <span className="app-concierge-eyebrow">{t("app.brief.eyebrow")}</span>
              <p>
                <span id="concierge-title">
                  {t("app.hero.title")}
                  <br />
                  <em>{t("app.hero.titleEmphasis")}</em>
                </span>
              </p>
              <span>{t("app.brief.desc")}</span>
            </div>
            <div className="app-brief-signals" aria-label={t("app.brief.signals")}>
              <span>
                <MapPin aria-hidden="true" />
                <span className="min-w-0 truncate">
                  {signedMember?.client.city
                    ? cityName(signedMember.client.city, locale)
                    : t("app.brief.anyCity")}
                </span>
              </span>
              <span>
                <Gem aria-hidden="true" />
                <span className="min-w-0 truncate">
                  {favoriteProfiles.length > 0
                    ? `${favoriteProfiles.length} ${t("app.brief.saved")}`
                    : t("app.brief.openShortlist")}
                </span>
              </span>
              <span>
                <ShieldCheck aria-hidden="true" />
                <span className="min-w-0 truncate">{t("app.brief.private")}</span>
              </span>
            </div>
            {/* The first thing a new guest wants is to see who is there: the
                catalogue is the main action, the shortlist and the concierge
                stay one tap away beside it. */}
            <Link to="/profiles" onClick={() => haptic.tap()} className="app-browse-primary">
              <LayoutGrid aria-hidden="true" />
              <span>{t("app.browse.cta")}</span>
              {visibleProfiles.length > 0 && (
                <span className="app-browse-count">{visibleProfiles.length}</span>
              )}
              <ArrowRight aria-hidden="true" />
            </Link>
            <div className="app-brief-actions">
              <Link to="/match" onClick={() => haptic.tap()} className="app-brief-secondary">
                {t("app.brief.cta")} <Sparkles aria-hidden="true" />
              </Link>
              <Link to="/contact" onClick={() => haptic.tap()} className="app-brief-secondary">
                {t("app.brief.concierge")} <MessageCircle aria-hidden="true" />
              </Link>
            </div>
          </>
        ) : (
          <HomeCommandCenter
            signedIn={!!signedMember}
            leads={signedMember?.leads ?? []}
            favoriteCount={favoriteProfiles.length}
            city={signedMember?.client.city}
            pendingReplies={signedMember?.pendingReplies ?? 0}
            embedded
          />
        )}
        {/* «Вечер одной фразой» is another way into the same concierge, so it is
            one line in this card, not a card of its own. It lives in the bot
            (src/bot/evening.ts): one sentence or voice message, the models'
            agents answer, the guest picks. */}
        <button type="button" className="app-concierge-evening" onClick={() => openBot("evening")}>
          <Mic aria-hidden="true" />
          <span>{t("home.evening.inline")}</span>
          <ArrowUpRight aria-hidden="true" />
        </button>
        {/* The reply promise lives here, so the concierge is offered once. */}
        <p className="app-concierge-reply">
          <Clock3 aria-hidden="true" />
          {replyPromise}
        </p>
        <span className="app-hero-glow" aria-hidden="true" />
        <BrandMark className="app-hero-crest" size={208} />
      </section>

      {/* Cities right under the greeting: a guest picks where they are and
          lands in that city's catalogue in one tap. Only cities with someone
          in them, so no card leads to an empty page. */}
      {cityCards.length > 0 && (
        <section className="app-section-block home-cities-block" aria-labelledby="cities-title">
          <div className="app-section-heading">
            <div>
              <h2 id="cities-title">{t("app.cities.title")}</h2>
            </div>
            <Link to="/cities" onClick={() => haptic.tap()}>
              <span className="app-link-text">{t("app.allCities")}</span>{" "}
              <ArrowRight aria-hidden="true" />
            </Link>
          </div>
          <ul className="home-city-rail">
            {cityCards.map((city, index) => (
              <CityCard key={city.slug} city={city} index={index} />
            ))}
          </ul>
        </section>
      )}

      <section className="app-section-block app-featured-block">
        <div className="app-section-heading">
          <div>
            <h2>{t("app.recommended")}</h2>
          </div>
          <div className="app-section-actions">
            <div role="group" aria-label={t("catalog.view")} className="mini-view-switch">
              {(
                [
                  ["grid", LayoutGrid, "catalog.view.grid"],
                  ["rail", GalleryHorizontal, "catalog.view.rail"],
                ] as const
              ).map(([id, Icon, label]) => (
                <button
                  key={id}
                  type="button"
                  className="relative hit-44"
                  aria-pressed={homeView === id}
                  aria-label={t(label)}
                  title={t(label)}
                  onClick={() => {
                    haptic.select();
                    setHomeView(id);
                  }}
                >
                  <Icon aria-hidden="true" />
                </button>
              ))}
            </div>
            <Link to="/profiles" onClick={() => haptic.tap()}>
              <span className="app-link-text">{t("app.allProfiles")}</span>{" "}
              <ArrowRight aria-hidden="true" />
            </Link>
          </div>
        </div>
        <div
          className={`mini-profile-rail ${homeView === "grid" ? "is-grid" : ""}`}
          role="region"
          aria-label={t("app.recommended")}
          aria-busy={loading || undefined}
        >
          {loading ? (
            <>
              {[0, 1, 2].map((i) => (
                <div key={i} className="mini-profile-skeleton" aria-hidden="true" />
              ))}
            </>
          ) : isError && profiles.length === 0 ? (
            <div className="app-rail-state" role="alert">
              <p>{t("error.desc")}</p>
              <button
                type="button"
                onClick={() => {
                  haptic.tap();
                  void refetch();
                }}
              >
                {t("error.retry")}
              </button>
            </div>
          ) : featured.length === 0 ? (
            <div className="app-rail-state" role="status">
              <p>{t("app.catalogEmpty")}</p>
              <Link to="/contact" onClick={() => haptic.tap()}>
                {t("cta.inquiry")} <ArrowRight aria-hidden="true" />
              </Link>
            </div>
          ) : (
            shown.map((profile, index) => (
              <MiniProfileCard key={profile.id} profile={profile} index={index} />
            ))
          )}
        </div>
      </section>

      {recent.length > 0 && (
        <section className="app-section-block app-recent-block" aria-labelledby="recent-title">
          <div className="app-section-heading">
            <div>
              <Clock3 className="app-recent-icon" aria-hidden="true" />
              <h2 id="recent-title">{t("home.recent.title")}</h2>
            </div>
            <button
              type="button"
              className="app-recent-clear"
              aria-label={t("home.recent.clearLabel")}
              onClick={() => {
                haptic.select();
                clearRecent();
              }}
            >
              {t("home.recent.clear")}
            </button>
          </div>
          <ul className="recent-rail">
            {recent.map((profile) => (
              <RecentChip key={profile.id} profile={profile} />
            ))}
          </ul>
        </section>
      )}

      <section className="app-section-block">
        <div className="app-section-heading">
          <div>
            <h2>{t("app.quick.title")}</h2>
          </div>
          <Link to="/services" onClick={() => haptic.tap()}>
            {t("app.quick.all")} <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        <div className="app-quick-grid">
          <Link
            to="/profiles"
            onClick={() => haptic.tap()}
            className="app-quick-card app-quick-gold"
          >
            <span className="app-quick-icon" aria-hidden="true">
              <Gem />
            </span>
            <strong>{t("app.quick.catalog")}</strong>
            <small>{t("app.quick.catalogNote")}</small>
          </Link>
          <Link to="/cities" onClick={() => haptic.tap()} className="app-quick-card app-quick-rose">
            <span className="app-quick-icon" aria-hidden="true">
              <MapPin />
            </span>
            <strong>{t("app.quick.cities")}</strong>
            <small>{liveCountries || t("app.quick.citiesNote")}</small>
          </Link>
          <Link
            to="/services"
            onClick={() => haptic.tap()}
            className="app-quick-card app-quick-plum"
          >
            <span className="app-quick-icon" aria-hidden="true">
              <Layers />
            </span>
            <strong>{t("app.quick.formats")}</strong>
            <small>{t("app.quick.formatsNote")}</small>
          </Link>
          <Link to="/premium" onClick={() => haptic.tap()} className="app-quick-card app-quick-ink">
            <span className="app-quick-icon" aria-hidden="true">
              <KeyRound />
            </span>
            <strong>{t("app.quick.private")}</strong>
            <small>{t("app.quick.privateNote")}</small>
          </Link>
        </div>
      </section>

      <section className="app-trust-row">
        <div>
          <ShieldCheck aria-hidden="true" />
          <span>{t("app.trust.private")}</span>
        </div>
        <div>
          <MessageCircle aria-hidden="true" />
          <span>{t("app.trust.telegram")}</span>
        </div>
      </section>

      {/* Phones and the Mini App close on the crest; a desktop visitor gets the
          same footer as every other page (sections, company, legal). */}
      <div className="lg:hidden">
        <div className="app-home-crest">
          <span aria-hidden="true" />
          <BrandLockup className="w-[10.5rem]" />
          <span aria-hidden="true" />
        </div>

        <div className="app-home-lang">
          <LanguageSwitcher />
        </div>
      </div>
      <div className="hidden lg:block [&_.container-page]:px-0">
        <MoreLinks />
      </div>
    </div>
  );
}
