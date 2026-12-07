import { CityClock } from "@/components/site/CityClock";
import {
  createFileRoute,
  Link,
  notFound,
  useCanGoBack,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { addRecent } from "@/lib/recent";
import { ArrowRight, ArrowUpRight, ChevronDown, Lock, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { getProfile, isPlaceholderProfile, similarProfiles } from "@/lib/profiles";
import { markViewed } from "@/lib/recently-viewed";
import { catalogQuery, serviceCatalogQuery, useSettings } from "@/lib/useCatalog";
import { useCatalogWithClosed } from "@/lib/useClosedCatalog";
import { useMemberProfile } from "@/lib/useMemberProfile";
import { managerChatLink, priceRequestText } from "@/lib/site-content";
import {
  getCity,
  cityName as localCityName,
  countryName as localCountryName,
  languageLabel,
} from "@/lib/cities";
import { AvailabilityMark, ProfileCard } from "@/components/site/ProfileCard";
import { ProfileGallery } from "@/components/site/ProfileGallery";
import { Reveal } from "@/components/site/Reveal";
import { FavoriteButton, ShareButton } from "@/components/site/ProfileActions";
import { ProfileStepper } from "@/components/site/ProfileStepper";
import { ReportButton } from "@/components/site/PartnerLinks";
import { useI18n } from "@/lib/i18n";
import {
  getInitData,
  useBackButton,
  useMainButton,
  haptic,
  isTelegram,
  launchContext,
  tg,
  waitForInitData,
} from "@/lib/telegram";
import { requestPrice } from "@/lib/inquiry.server";
import { toast } from "@/lib/toast";
import { absoluteUrl, breadcrumbs, CONTACTS, localeFromSearch, pick, seo } from "@/lib/site";
import { CRUMB, SEO_COPY } from "@/lib/locales/seo";
import { Reviews } from "@/components/site/Reviews";
import { photoSrc } from "@/lib/image";
import {
  WRITTEN_IN_RUSSIAN,
  isForeignText,
  ownerTextAttrs,
  profileIntro,
} from "@/lib/profile-i18n";
import { track } from "@/lib/track";
import { trackActivity } from "@/lib/activity";
import { presenceProfile } from "@/lib/presence";
import { profileBusyDays } from "@/lib/calendar.server";
import { formatDay, isDayKey, nextFreeDay, todayKey, urgencyOf } from "@/lib/calendar";
import { AvailabilityCalendar } from "@/components/site/AvailabilityCalendar";
import { publicTrustLabel } from "@/lib/trust-policy";
import { ownerKindLabel } from "@/lib/owner-kind";
import { AvailabilityWatch } from "@/components/site/AvailabilityWatch";
import { profileCitySlugs } from "@/lib/profile-locations";
import { TrustNotes } from "@/components/site/TrustNotes";
import { priceGuideLabel, priceGuideShort } from "@/lib/price-guide";
import { freshnessLabel } from "@/lib/freshness";
import { cameFromCatalog, lastCatalogSearch } from "@/lib/catalog-return";
import { TrustPassport } from "@/components/site/TrustPassport";
import { ProfileChecks } from "@/components/site/ProfileChecks";
import { hasLivePassport } from "@/lib/profile-checks";
import { ChatNote, ChatWithModelButton, ProfileContactsBlock } from "@/components/site/ModelChat";
import { IncludedServices } from "@/components/site/IncludedServices";
import { PremiumAccessPromo } from "@/components/site/PremiumAccessPromo";

const absoluteImage = (url: string) => (/^https?:\/\//i.test(url) ? url : absoluteUrl(url));

export const Route = createFileRoute("/profiles/$id")({
  // ?date= arrives from the catalogue's "free on a date" filter.
  validateSearch: (s: Record<string, unknown>): { lang?: string; date?: string } => ({
    ...(typeof s.lang === "string" ? { lang: s.lang } : {}),
    ...(typeof s.date === "string" && isDayKey(s.date) ? { date: s.date } : {}),
  }),
  loader: async ({ context, params }) => {
    const profile = getProfile(await context.queryClient.ensureQueryData(catalogQuery), params.id);
    // Closed profiles are deliberately fetched only in the browser after a
    // Telegram session is established. Keep those links usable in the Mini
    // App, while making an ordinary browser request for an unknown profile a
    // real HTTP 404 instead of a crawlable soft 404.
    if (!profile && typeof window === "undefined") throw notFound();
    // A profile on the agency's default formats shows the shared list (in the
    // SSR HTML too); its loss never breaks the profile page.
    if (profile && !profile.includedServices) {
      const defaults = await context.queryClient
        .ensureQueryData(serviceCatalogQuery)
        .catch(() => undefined);
      if (defaults)
        return {
          ...profile,
          includedServices: defaults.map((service) => ({
            ...service,
            source: "default" as const,
          })),
        };
    }
    return profile ?? null;
  },
  head: ({ params, match, loaderData: p }) => {
    const locale = localeFromSearch(match.search);
    const path = `/profiles/${params.id}`;
    if (!p) return seo({ ...SEO_COPY.profile, path, locale, noindex: true });
    const where = profileCitySlugs(p).length
      ? ` · ${profileCitySlugs(p)
          .map((slug) => localCityName(slug, locale))
          .join(", ")}`
      : "";
    const line = profileIntro(p, locale);
    // Search snippets show ~160 characters: a long owner-written line is cut
    // at a word so the price and 18+ note after it stay visible.
    const short = line.length > 100 ? `${line.slice(0, 100).replace(/\s+\S*$/, "")}…` : line;
    const intro = short ? `${short.replace(/[.!?]$/, "")}${short.endsWith("…") ? " " : ". "}` : "";
    return seo({
      title: `${p.name}, ${p.age}${where}`,
      description: `${intro}${pick(SEO_COPY.profile.description, locale)}`,
      path,
      locale,
      image: p.heroImageUrl ? absoluteImage(photoSrc(p.heroImageUrl, 960)) : undefined,
      // Demo profiles shown before the owner adds real ones are not for search.
      noindex: isPlaceholderProfile(p.id),
      jsonLd: [
        breadcrumbs(
          [
            [pick(CRUMB.home, locale), "/"],
            [pick(CRUMB.profiles, locale), "/profiles"],
            [p.name, path],
          ],
          locale,
        ),
      ],
    });
  },
  component: ProfileDetail,
});

/** Price guide copy: the guide is a floor; the concierge names the exact terms. */
const PRICE_COPY: Record<string, { guide: string; exact: string }> = {
  ru: {
    guide: "Ориентир",
    exact:
      "Нижняя граница за время сопровождения. Точную стоимость под ваш формат назовёт консьерж.",
  },
  en: {
    guide: "Guide price",
    exact:
      "The starting rate for the companion's time. The concierge confirms the exact price for your plans.",
  },
  ar: {
    guide: "سعر استرشادي",
    exact: "هذا هو الحد الأدنى لوقت المرافقة. يؤكد الكونسيرج السعر الدقيق حسب خطتك.",
  },
};

function ProfileDetail() {
  const { id } = Route.useParams();
  const nav = useNavigate();
  const router = useRouter();
  const { t, locale } = useI18n();
  const { profiles, isLoading, isError, refetch } = useCatalogWithClosed();
  const profile = getProfile(profiles, id);

  // Remember this profile for the guest's private "Для вас" recommendations.
  useEffect(() => {
    if (profile?.id) markViewed(profile.id);
  }, [profile?.id]);

  // Inside Telegram the native MainButton is the CTA; elsewhere we render our
  // own sticky bar. Resolved after mount to keep SSR deterministic.
  const [tgClient, setTgClient] = useState<boolean | null>(null);
  // The native button also shows in a Telegram launch without signed data (a
  // reply-keyboard button), so the page bar follows the client, not the login.
  const [nativeCta, setNativeCta] = useState<boolean | null>(null);
  useEffect(() => {
    setTgClient(isTelegram());
    setNativeCta(launchContext() === "telegram");
  }, []);

  // "Ask for rates" opens a chat with the manager with the profile already
  // named in the draft. Without a configured channel the request form is used.
  const settings = useSettings();
  const managerContacts = {
    telegram: settings?.telegram || CONTACTS.telegram,
    whatsapp: settings?.whatsapp || CONTACTS.whatsapp,
  };
  const hasChat = managerChatLink(managerContacts, "") !== null;
  const [asking, setAsking] = useState(false);
  // Signed in with Telegram on the website: the server knows who asks, so the
  // request reaches the managers directly, as it does from the Mini App.
  const member = useMemberProfile();
  const siteSignedIn = tgClient === false && member.data?.signedIn === true;

  // Availability calendar: busy days come from the managers; the guest may
  // pick a free day, which then travels with every request below.
  // A date chosen in the catalogue comes along, unless it is past or booked.
  const { date: wantedDate } = Route.useSearch();
  const [date, setDate] = useState<string | null>(() =>
    wantedDate && wantedDate >= todayKey() ? wantedDate : null,
  );
  // The loader already put the default formats into its copy of the profile
  // (rendered on the server, so the first client render matches).
  const loaded = Route.useLoaderData();
  const { data: serviceCatalog } = useQuery({
    ...serviceCatalogQuery,
    enabled: !!profile && !profile.includedServices && loaded?.id !== profile.id,
  });
  const defaultServices =
    (loaded && loaded.id === profile?.id ? loaded.includedServices : undefined) ??
    serviceCatalog?.map((service) => ({ ...service, source: "default" as const }));
  const { data: busyList } = useQuery({
    queryKey: ["busy-days", id],
    queryFn: async () =>
      profileBusyDays({ data: { profileId: id, initData: await waitForInitData(1500) } }),
    enabled: tgClient !== null,
    staleTime: 60_000,
  });
  const busy = useMemo(() => new Set(busyList ?? []), [busyList]);
  useEffect(() => {
    if (date && busy.has(date)) setDate(null);
  }, [busy, date]);
  // "today, 7 December" reads faster than a weekday the guest has to place.
  const dayLabel = (day: string) => {
    const soon = urgencyOf(day, todayKey());
    const d = formatDay(day, locale, !soon);
    return soon ? `${t(soon === "today" ? "cal.today" : "cal.tomorrow")}, ${d}` : d;
  };
  const dateLabel = date ? dayLabel(date) : undefined;

  const openDraft = () => {
    if (!profile) return;
    const link = managerChatLink(
      managerContacts,
      priceRequestText({
        locale,
        name: profile.name,
        age: profile.age,
        city: getCity(profile.citySlug)?.[locale === "ru" ? "ru" : "en"],
        // Absolute: the manager may read it on another day.
        date: date ? formatDay(date, locale, true) : undefined,
        url: `${window.location.origin}/profiles/${profile.id}`,
      }),
    );
    if (!link) return;
    const w = tg();
    if (w && isTelegram()) {
      if (link.telegram) w.openTelegramLink(link.url);
      else w.openLink(link.url);
    } else {
      window.open(link.url, "_blank", "noopener");
    }
  };

  // In the Mini App the request goes to the managers at once (no message for
  // the guest to confirm); on the website, or if that fails, a chat opens with
  // the profile already named in the draft.
  const askPrice = async () => {
    if (!profile || asking) return;
    haptic.tap();
    track("price_click", { profileId: profile.id, citySlug: profile.citySlug });
    const initData = isTelegram() ? getInitData() : "";
    if (initData || siteSignedIn) {
      setAsking(true);
      try {
        const city = getCity(profile.citySlug);
        const r = await requestPrice({
          data: {
            initData,
            profileId: profile.id,
            profileName: profile.name,
            city: city ? city.ru : "",
            date,
            locale,
          },
        });
        if (r.ok) {
          haptic.success();
          // A guest without @username cannot be written to first.
          if (r.reachable || !hasChat) toast(t("price.sent"));
          else if (initData) {
            toast(t("price.sent"));
            openDraft();
          } else
            // On the website a new tab opened after a network round trip is
            // blocked as a pop-up: the guest opens the chat with one tap.
            toast(t("price.sent"), {
              action: { label: t("premium.manual.openBot"), onClick: openDraft },
              duration: 15_000,
            });
          return;
        }
      } catch (e) {
        console.error("[price] request failed:", e);
      } finally {
        setAsking(false);
      }
    }
    if (hasChat) openDraft();
    else
      nav({
        to: "/book/$profileId",
        params: { profileId: profile.id },
        search: { date: date ?? undefined },
      });
  };
  const canAskPrice = hasChat || tgClient === true || siteSignedIn;

  // Computed after mount: a relative date must not differ between SSR and client.
  const [freshness, setFreshness] = useState<string | null>(null);
  const updatedAt = profile?.updatedAt;
  useEffect(() => setFreshness(freshnessLabel(updatedAt, locale)), [updatedAt, locale]);

  const viewedId = profile?.id;
  const viewedCity = profile?.citySlug;
  useEffect(() => {
    if (viewedId)
      track("profile_view", {
        profileId: viewedId,
        citySlug: viewedCity,
        onceKey: `v:${viewedId}`,
      });
  }, [viewedId, viewedCity]);

  // Straight from the catalogue: a history step keeps its filters and scroll.
  // Read after mount: the catalogue records its exit as it unmounts.
  const fromCatalog = useRef(false);
  useEffect(() => {
    fromCatalog.current = cameFromCatalog();
  }, []);
  // Any other in-app screen (home, favourites, a chat) is stepped back to as
  // well; only a profile that opened the app falls back to the catalogue.
  const canGoBack = useCanGoBack();
  useBackButton(() => {
    if (profile?.closed) return void nav({ to: "/premium" });
    if (fromCatalog.current || canGoBack) return router.history.back();
    nav({ to: "/profiles", search: lastCatalogSearch() as never });
  });
  useMainButton(
    canAskPrice ? t("cta.askPrice") : t("cta.invite"),
    () => {
      if (canAskPrice) return void askPrice();
      haptic.tap();
      if (profile)
        nav({
          to: "/book/$profileId",
          params: { profileId: profile.id },
          search: { date: date ?? undefined },
        });
    },
    { visible: !!profile, progress: asking },
  );

  const viewedName = profile?.name;
  useEffect(() => {
    if (viewedName && viewedId) trackActivity("profile_view", { id: viewedId, name: viewedName });
  }, [id, viewedId, viewedName]);
  // Managers see which profile the guest has open right now.
  useEffect(() => {
    if (!viewedName || !viewedId) return;
    presenceProfile({ id: viewedId, name: viewedName });
    return () => presenceProfile(null);
  }, [viewedId, viewedName]);

  // "Recently viewed" on the home screen: public profiles only, this device only.
  const viewedClosed = profile?.closed;
  useEffect(() => {
    if (viewedId && !viewedClosed) addRecent(viewedId);
  }, [viewedId, viewedClosed]);

  const similar = useMemo(
    () => (profile ? similarProfiles(profiles, profile, 4) : []),
    [profiles, profile],
  );

  // Closed (club) profiles load only on the client, so until mount an unknown
  // id renders the skeleton on both sides instead of a 404 that then flips.
  if (!profile && (isLoading || tgClient === null)) return <ProfileSkeleton />;

  // The catalogue did not load: the profile may well exist, so no 404.
  if (!profile && isError) {
    return (
      <div className="container-narrow pt-20 pb-16 text-center" role="alert">
        <p className="meta text-ink-muted">{t("error.eyebrow")}</p>
        <h1 className="mt-4 display-md text-ink">{t("error.title")}</h1>
        <p className="mt-3 text-[0.9375rem] text-ink-2 max-w-sm mx-auto leading-relaxed">
          {t("error.desc")}
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => {
              haptic.tap();
              void refetch();
            }}
            className="btn-primary"
          >
            {t("error.retry")}
          </button>
          <Link to="/profiles" className="btn-secondary">
            {t("profile.toCatalog")}
          </Link>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="container-narrow pt-20 pb-16 text-center">
        <p className="meta text-ink-muted">404</p>
        <h1 className="mt-4 display-md text-ink">{t("profile.notFound")}</h1>
        <Link to="/profiles" className="mt-8 btn-secondary">
          {t("profile.toCatalog")}
        </Link>
      </div>
    );
  }

  const city = getCity(profile.citySlug);
  const profileLocations = profileCitySlugs(profile);
  const cityName = profileLocations.map((slug) => localCityName(slug, locale)).join(" · ");
  const countryName = [
    ...new Set(
      profileLocations
        .map((slug) => getCity(slug)?.country)
        .filter((country): country is NonNullable<typeof city>["country"] => Boolean(country))
        .map((country) => localCountryName(country, locale)),
    ),
  ].join(" · ");
  const images =
    profile.gallery.length > 0
      ? profile.gallery
      : profile.heroImageUrl
        ? [profile.heroImageUrl]
        : [];

  const goBook = () => {
    haptic.tap();
    nav({
      to: "/book/$profileId",
      params: { profileId: profile.id },
      search: { date: date ?? undefined },
    });
  };
  const firstFree = busyList ? nextFreeDay(busy, todayKey()) : null;
  const bodyLabels =
    locale === "en"
      ? { weight: "Weight", bust: "Bust", measurements: "Measurements", kg: "kg" }
      : locale === "ar"
        ? { weight: "الوزن", bust: "الصدر", measurements: "المقاسات", kg: "كغ" }
        : { weight: "Вес", bust: "Грудь", measurements: "Параметры", kg: "кг" };

  const details: { label: string; value: React.ReactNode }[] = [
    { label: t("common.city"), value: countryName ? `${cityName}, ${countryName}` : cityName },
    ...(profile.languages.length
      ? [
          {
            label: t("common.language"),
            value: profile.languages.map((l) => languageLabel(l, locale)).join(", "),
          },
        ]
      : []),
    ...(profile.heightCm
      ? [{ label: t("profile.height"), value: `${profile.heightCm} ${t("profile.cm")}` }]
      : []),
    ...(profile.weightKg
      ? [{ label: bodyLabels.weight, value: `${profile.weightKg} ${bodyLabels.kg}` }]
      : []),
    ...(profile.bust ? [{ label: bodyLabels.bust, value: profile.bust }] : []),
    ...(profile.measurements
      ? [{ label: bodyLabels.measurements, value: profile.measurements }]
      : []),
    ...(profile.details ?? []).map((detail) => ({ label: detail.label, value: detail.value })),
    ...(profile.travelAvailable
      ? [{ label: t("profile.travel"), value: t("profile.travelYes") }]
      : []),
  ];

  // Key facts under the name: the city is already in the eyebrow above it.
  const params = details.slice(1);
  const showStickyCta = nativeCta === false;
  // The short intro and the bio are often the same text; show it once.
  const introText = profileIntro(profile, locale);
  const bioNorm = flatText(profile.bio ?? "");
  const introNorm = flatText(introText);
  const showIntro =
    (profile.shortIntro || locale !== "ru") && !(introNorm && bioNorm.includes(introNorm));
  const showBio = Boolean(profile.bio) && !(showIntro && introNorm === bioNorm);

  return (
    <>
      <section
        className={`pt-0 md:pt-6 pb-2 md:pb-24 ${showStickyCta && similar.length === 0 ? "max-lg:pb-32" : ""}`}
      >
        <div className="container-page">
          {/* Breadcrumbs — the web back-navigation on wide screens. On a phone the
              photo starts right under the top bar (the Telegram back button,
              the top bar and the tab bar already lead back). */}
          <nav aria-label={t("profile.breadcrumbs")} className="hidden md:block md:mb-6">
            <ol className="flex items-center gap-2 meta text-ink-muted min-w-0">
              <li>
                <Link
                  to="/profiles"
                  search={lastCatalogSearch() as never}
                  className="inline-flex items-center min-h-11 hover:text-ink transition-colors"
                >
                  {t("nav.catalog")}
                </Link>
              </li>
              {city && (
                <li className="inline-flex items-center gap-2">
                  <span aria-hidden="true">/</span>
                  <Link
                    to="/cities/$slug"
                    params={{ slug: city.slug }}
                    className="inline-flex items-center min-h-11 hover:text-ink transition-colors"
                  >
                    {cityName}
                  </Link>
                </li>
              )}
              <li className="inline-flex items-center gap-2 min-w-0">
                <span aria-hidden="true">/</span>
                <span aria-current="page" className="truncate text-ink">
                  {profile.name}
                </span>
              </li>
            </ol>
          </nav>

          <div className="lg:flex lg:justify-center lg:gap-x-16 xl:gap-x-20 lg:items-start">
            {/* Gallery — full-bleed on phones. On desktop it stays in view while
                the details scroll, so it is sized to fit the screen height
                (4:5 photo + thumbnail row ≈ 6rem) and the details sit right
                beside it instead of across an empty gutter. */}
            {/* Tablets: the photo is capped to the screen height, so the name and
                status show without scrolling past a full-width portrait. */}
            <div className="profile-detail-gallery -mx-5 md:mx-auto md:max-lg:w-[min(100%,calc((100svh-var(--topbar-h)-10rem)*0.8))] lg:shrink-0 lg:w-[min(calc((100svh-var(--topbar-h)-9rem)*0.8),52%)] lg:sticky lg:top-[calc(var(--topbar-h)+1.5rem)] animate-fade-in">
              <ProfileGallery
                images={images}
                name={profile.name}
                overlay={
                  profile.featured ? (
                    <span className="pointer-events-none absolute top-5 start-5 z-[3] badge-gold">
                      {t("home.featured.eyebrow")}
                    </span>
                  ) : undefined
                }
              />
            </div>

            {/* On a phone the gallery is the first thing the guest sees. Keep
                the decision-making facts directly under it instead of making
                the guest scroll past a second editorial header. The desktop
                layout keeps its larger identity block beside the gallery. */}
            <div
              className="profile-mobile-summary md:hidden animate-fade-up"
              aria-label={profile.name}
            >
              <div className="min-w-0">
                <p className="meta text-ink-muted truncate">
                  {countryName ? `${cityName} · ${countryName}` : cityName}
                </p>
                <div className="mt-1.5 flex items-baseline gap-2.5 min-w-0">
                  {/* One <h1> per page for search engines: the desktop block
                      below carries it; only one of the two is ever visible. */}
                  <p
                    role="heading"
                    aria-level={1}
                    className="serif text-[2rem] leading-none tracking-[-0.025em] text-ink truncate"
                  >
                    {profile.name}
                  </p>
                  <span className="shrink-0 text-[0.9375rem] text-ink-muted tabular-nums [unicode-bidi:isolate]">
                    {profile.age}
                  </span>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.8125rem] text-ink-2">
                  <AvailabilityMark value={profile.availability} />
                  {profile.travelAvailable && (
                    <span className="text-ink-muted">{t("common.travels")}</span>
                  )}
                  {profile.priceGuide && (
                    <span className="text-ink tabular-nums [unicode-bidi:isolate]">
                      {priceGuideShort(profile.priceGuide, locale)}
                    </span>
                  )}
                  {ownerKindLabel(profile.ownerKind, locale) && (
                    <span className="text-ink-muted">
                      {ownerKindLabel(profile.ownerKind, locale)}
                    </span>
                  )}
                </div>
                {(profile.trustStatus !== "unverified" || freshness) && (
                  <p className="mt-2 text-[11px] text-ink-muted">
                    {profile.trustStatus !== "unverified" &&
                      publicTrustLabel(profile.trustStatus, profile.trustRole, locale)}
                    {profile.trustStatus !== "unverified" && freshness ? " · " : ""}
                    {freshness}
                  </p>
                )}
              </div>
              <div className="profile-mobile-summary-actions">
                <FavoriteButton id={profile.id} />
                <ShareButton id={profile.id} name={profile.name} />
              </div>
            </div>

            {/* The desktop identity block (with the checks) is hidden on a
                phone, so the guest there sees what the profile was verified
                by right under the summary. */}
            <div className="md:hidden">
              <TrustPassport profile={profile} locale={locale} />
              {!hasLivePassport(profile.id) && (
                <ProfileChecks checks={profile.checks} locale={locale} />
              )}
            </div>

            {/* Info */}
            <div className="profile-detail-info mt-5 lg:mt-0 lg:flex lg:flex-col lg:flex-1 lg:min-w-0 lg:max-w-[34rem]">
              <div className="profile-desktop-identity animate-fade-up">
                <p className="meta text-ink-muted">
                  {countryName ? `${cityName} · ${countryName}` : cityName}
                </p>
                {city && (
                  <CityClock
                    timezone={city.timezone}
                    place={locale === "ru" ? city.ruIn : localCityName(city.slug, locale)}
                    className="mt-2"
                  />
                )}
                {profile.closed && (
                  <p className="mt-3 inline-flex items-center gap-1.5 meta-xs text-brand">
                    <Lock className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                    {t("premium.badge")}
                  </p>
                )}
                <h1 className="mt-4 display-lg text-ink">
                  {profile.name}
                  <span className="sr-only">, </span>
                  <span className="ms-3 font-sans text-[1.125rem] md:text-xl font-normal tracking-normal text-ink-muted tabular-nums align-[0.35em] [unicode-bidi:isolate]">
                    {profile.age}
                  </span>
                </h1>
                <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.875rem] text-ink-2">
                  <AvailabilityMark value={profile.availability} />
                  {profile.travelAvailable && (
                    <span className="text-ink-muted">{t("common.travels")}</span>
                  )}
                  {ownerKindLabel(profile.ownerKind, locale) && (
                    <span className="text-ink-muted">
                      {ownerKindLabel(profile.ownerKind, locale)}
                    </span>
                  )}
                </p>
                {profile.trustStatus !== "unverified" && (
                  <p className="mt-3 text-[12px] text-ink-muted">
                    {publicTrustLabel(profile.trustStatus, profile.trustRole, locale)}
                  </p>
                )}
                <TrustPassport profile={profile} locale={locale} />
                {!hasLivePassport(profile.id) && (
                  <ProfileChecks checks={profile.checks} locale={locale} />
                )}
                {freshness && <p className="mt-2 text-[12px] text-ink-muted">{freshness}</p>}
                <div className="mt-5 flex items-center gap-3">
                  <FavoriteButton id={profile.id} />
                  <ShareButton id={profile.id} name={profile.name} />
                  <ReportButton id={profile.id} />
                </div>
              </div>

              {/* Parameters first: a compact spec sheet, what a guest decides on. */}
              {params.length > 0 && (
                <dl
                  aria-label={t("profile.details")}
                  className="profile-params mt-7 animate-fade-up delay-1"
                >
                  {params.map((d) => (
                    <div key={d.label}>
                      <dt>{d.label}</dt>
                      <dd>{d.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {profile.interests.length > 0 && (
                <ul className="mt-4 flex flex-wrap gap-1.5" aria-label={t("profile.interests")}>
                  {profile.interests.map((l) => (
                    <li key={l} {...ownerTextAttrs(l, locale)} className="profile-tag">
                      {l}
                    </li>
                  ))}
                </ul>
              )}

              {showIntro && (
                <p className="mt-8 serif italic font-light text-[1.5rem] md:text-[1.75rem] leading-[1.3] text-ink text-balance animate-fade-up delay-1">
                  {introText}
                </p>
              )}

              {/* Phones read about her and the dates before the buttons (the
                  sticky bar / Telegram button already asks for rates); the
                  desktop column keeps the buttons right after the facts. */}
              {showBio && (
                <Reveal className="mt-8 lg:order-1 lg:mt-10">
                  <h2 className="meta text-ink-muted mb-3">{t("profile.about")}</h2>
                  {isForeignText(profile.bio, locale) && (
                    <p className="mb-2 text-[12px] text-ink-muted">{WRITTEN_IN_RUSSIAN[locale]}</p>
                  )}
                  <p
                    {...ownerTextAttrs(profile.bio, locale)}
                    className="text-[1rem] leading-[1.7] text-ink-2 whitespace-pre-line"
                  >
                    {profile.bio}
                  </p>
                </Reveal>
              )}

              {/* Dates fold away: one line with the next free day, the full
                  calendar on demand. */}
              <Reveal className="mt-6 lg:order-1 lg:mt-10">
                <details className="profile-dates group" open={!!date}>
                  <summary className="flex items-center justify-between gap-4 py-4 border-y border-line cursor-pointer list-none">
                    <span className="min-w-0">
                      <span className="block meta text-ink-muted">{t("cal.title")}</span>
                      <span className="mt-1 block text-[0.9375rem] text-ink truncate">
                        {date
                          ? dateLabel
                          : firstFree
                            ? `${t("cal.nextFree")}: ${dayLabel(firstFree)}`
                            : t("cal.lede")}
                      </span>
                    </span>
                    <ChevronDown
                      className="w-5 h-5 shrink-0 text-ink-muted transition-transform duration-300 group-open:rotate-180"
                      strokeWidth={1.25}
                      aria-hidden="true"
                    />
                  </summary>
                  <div className="pt-5">
                    <AvailabilityCalendar
                      busy={busy}
                      mode="pick"
                      selected={date}
                      locale={locale}
                      onDay={(d) => {
                        haptic.select();
                        setDate((cur) => (cur === d ? null : d));
                      }}
                      labels={{
                        prev: t("cal.prev"),
                        next: t("cal.next"),
                        free: t("cal.free"),
                        busy: t("cal.busy"),
                      }}
                    />
                    <div className="mt-4 min-h-11 flex items-center justify-between gap-4 border-t border-line pt-3 text-[13px]">
                      {date ? (
                        <>
                          <span className="text-ink-muted">
                            {t("cal.chosen")}: <span className="text-ink">{dateLabel}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setDate(null)}
                            aria-label={t("cal.clear")}
                            className="w-11 h-11 -me-3 grid place-items-center text-ink-muted hover:text-ink"
                          >
                            <X className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                          </button>
                        </>
                      ) : firstFree ? (
                        <span className="text-ink-muted">
                          {t("cal.nextFree")}:{" "}
                          <span className="text-ink">{dayLabel(firstFree)}</span>
                        </span>
                      ) : null}
                    </div>
                    <AvailabilityWatch profileId={profile.id} selectedDay={date} />
                  </div>
                </details>
              </Reveal>

              <IncludedServices
                services={profile.includedServices ?? defaultServices}
                locale={locale}
                className="lg:mt-6"
              />

              {/* The price (or the note that terms come on request) sits right
                  above the buttons that ask for it. */}
              <div className="mt-7 animate-fade-up delay-1">
                {profile.priceGuide ? (
                  <>
                    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="meta text-ink-muted">
                        {PRICE_COPY[locale]?.guide ?? PRICE_COPY.en.guide}
                      </span>
                      <span className="serif text-[1.375rem] leading-tight text-ink tabular-nums [unicode-bidi:isolate]">
                        {priceGuideLabel(profile.priceGuide, locale)}
                      </span>
                    </p>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-muted">
                      {PRICE_COPY[locale]?.exact ?? PRICE_COPY.en.exact}
                    </p>
                  </>
                ) : (
                  <p className="text-[13px] leading-relaxed text-ink-muted">
                    {t("profile.priceNote")}
                  </p>
                )}
              </div>

              {/* CTA hierarchy: rates (primary: the Telegram MainButton in the
                  Mini App, this button on the web) → the chat and the request
                  form side by side → the concierge. */}
              <div className="profile-actions mt-5 animate-fade-up delay-2">
                {canAskPrice && !tgClient && (
                  <button
                    type="button"
                    onClick={() => void askPrice()}
                    disabled={asking}
                    className="profile-action btn-primary"
                  >
                    {t("cta.askPrice")}
                    <ArrowUpRight
                      className="w-4 h-4 rtl:-scale-x-100"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  </button>
                )}
                <div className="profile-action-secondary">
                  <ChatWithModelButton
                    profile={profile}
                    short
                    className="profile-action btn-secondary inline-flex items-center justify-center gap-2"
                  />
                  <button
                    type="button"
                    onClick={goBook}
                    className={`profile-action ${canAskPrice ? "btn-secondary" : "btn-primary"}`}
                  >
                    {t("cta.invite")}
                    <ArrowRight
                      className="profile-action-arrow w-4 h-4 rtl:rotate-180"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  </button>
                  {/* The chat already reaches the concierge; avoid a third button. */}
                  {!canAskPrice && (
                    <Link
                      to="/contact"
                      onClick={() => haptic.tap()}
                      className="profile-action btn-secondary"
                    >
                      {t("profile.askConcierge")}
                    </Link>
                  )}
                </div>
                {/* The fine print as one quiet list instead of loose paragraphs. */}
                <div className="profile-notes">
                  <ChatNote profile={profile} />
                  <TrustNotes className="profile-note-group" privacy={false} />
                </div>
                <ProfileContactsBlock profile={profile} />
              </div>

              {!profile.closed && (
                <div className="mt-6">
                  <PremiumAccessPromo compact />
                </div>
              )}

              {city && (
                <Reveal className="mt-8 lg:order-2 lg:mt-10">
                  <Link
                    to="/cities/$slug"
                    params={{ slug: city.slug }}
                    onClick={() => haptic.tap()}
                    className="group flex items-center justify-between gap-4 py-5 border-y border-line"
                  >
                    <span className="min-w-0">
                      <span className="block meta text-ink-muted">{t("profile.moreInCity")}</span>
                      <span className="mt-1.5 block serif text-[1.625rem] leading-tight text-ink truncate">
                        {cityName}
                      </span>
                    </span>
                    <ArrowUpRight
                      className="w-5 h-5 shrink-0 text-ink-muted group-hover:text-ink transition-colors rtl:-scale-x-100"
                      strokeWidth={1.25}
                      aria-hidden="true"
                    />
                  </Link>
                </Reveal>
              )}
            </div>
          </div>
        </div>
      </section>

      <ProfileStepper
        id={profile.id}
        nameOf={(pid) => getProfile(profiles, pid)?.name}
        photoOf={(pid) => getProfile(profiles, pid)?.heroImageUrl}
      />

      <Reviews profileId={profile.id} />

      {similar.length > 0 && (
        <section
          className={`pt-4 pb-10 md:pt-24 md:border-t md:border-line ${showStickyCta ? "max-lg:pb-28" : ""}`}
          aria-labelledby="similar-title"
        >
          <div className="container-page">
            <div className="flex items-end justify-between gap-4 mb-6 md:mb-12">
              <h2 id="similar-title" className="display-md text-ink">
                {t("profile.similar")}
              </h2>
              <Link
                to="/profiles"
                className="shrink-0 inline-flex items-center min-h-11 text-[0.9375rem] text-ink"
              >
                <span className="link-line">{t("cta.allCatalog")}</span>
              </Link>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 md:gap-x-8 gap-y-10">
              {similar.map((p, i) => (
                <ProfileCard key={p.id} profile={p} index={i} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Sticky mobile CTA (web only — Telegram shows its native MainButton) */}
      {showStickyCta && (
        <div
          data-bottom-bar
          className="lg:hidden fixed inset-x-0 bottom-0 z-40 surface-solid border-t border-line cta-safe animate-fade-in"
        >
          <div className="container-page pt-3 flex items-center gap-4">
            <div className="min-w-0 flex-1">
              <div className="serif text-[1.25rem] text-ink leading-tight truncate">
                {profile.name}
                <span className="sr-only">, </span>
                <span className="ms-2 font-sans text-[0.8125rem] text-ink-muted tabular-nums [unicode-bidi:isolate]">
                  {profile.age}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-x-3 text-[12px] text-ink-muted truncate">
                <AvailabilityMark value={profile.availability} />
                {profile.priceGuide && (
                  <span className="text-ink tabular-nums [unicode-bidi:isolate]">
                    {priceGuideShort(profile.priceGuide, locale)}
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={canAskPrice ? () => void askPrice() : goBook}
              className="profile-sticky-action btn-primary"
            >
              {canAskPrice ? t("cta.askPrice") : t("cta.invite")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Layout-matched loading state (prevents a "not found" flash while the catalogue loads). */
function ProfileSkeleton() {
  return (
    <section className="pt-2 md:pt-6 pb-16" aria-busy="true">
      <div className="container-page">
        <div className="hidden md:flex h-11 md:mb-6 items-center">
          <span className="h-2 w-40 skeleton-luxe" />
        </div>
        <div className="lg:flex lg:justify-center lg:gap-x-16 xl:gap-x-20">
          <div className="-mx-5 md:mx-auto md:max-lg:w-[min(100%,calc((100svh-var(--topbar-h)-10rem)*0.8))] lg:shrink-0 lg:w-[min(calc((100svh-var(--topbar-h)-9rem)*0.8),52%)] aspect-[4/5] skeleton-luxe" />
          <div className="mt-8 lg:mt-0 lg:flex-1 lg:max-w-[34rem] space-y-4">
            <div className="h-2.5 w-28 skeleton-luxe" />
            <div className="h-12 w-2/3 skeleton-luxe" />
            <div className="h-3 w-1/2 skeleton-luxe" />
            <div className="h-12 w-full rounded-full skeleton-luxe mt-10" />
          </div>
        </div>
      </div>
    </section>
  );
}

const flatText = (v: string) => v.replace(/\s+/g, " ").trim().toLowerCase();
