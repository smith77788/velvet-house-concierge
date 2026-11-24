import { Link } from "@tanstack/react-router";
import { Check, Lock, Video } from "lucide-react";
import { AVAILABILITY_TONE, cityName as cityLabel, languageLabel } from "@/lib/cities";
import type { ProfileRow } from "@/lib/profiles";
import type { Availability } from "@/lib/cities";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { fadeIn, photoSrc, photoSrcSet } from "@/lib/image";
import { Reveal } from "./Reveal";
import { FavoriteButton } from "./ProfileActions";
import { ownerKindLabel } from "@/lib/owner-kind";
import { profileCitySlugs } from "@/lib/profile-locations";
import { priceGuideShort } from "@/lib/price-guide";
import { checksCopy, videoFresh } from "@/lib/profile-checks";

/* -------------------------------------------------------------------------- */
/* Placeholder imagery                                                         */
/* -------------------------------------------------------------------------- */

// Four muted tonal grounds, chosen deterministically per name so a catalogue
// without photos still has rhythm (and SSR/CSR agree). Real portraits replace
// these 1:1 — the frame ratio never changes, so there is no layout shift.
const TONES = [
  ["#211c16", "#0b0a08"], // umber
  ["#1a1917", "#090908"], // smoke
  ["#241e17", "#0c0a08"], // bronze
  ["#181614", "#080707"], // sable
] as const;

const toneFor = (seed: string) => {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return TONES[h % TONES.length];
};

/**
 * Tasteful stand-in for a missing portrait — reads as a private, veiled
 * portrait rather than an empty slot: tonal gradient, film grain, a gold
 * hairline frame and a gold-leaf italic initial, with an optional discreet
 * caption. Fills its fixed-ratio parent.
 */
export function PortraitPlaceholder({
  name,
  size = "md",
  caption,
  lifted = false,
}: {
  name: string;
  /** sm: thumbnail chip; card: compact grid card without the inner frame. */
  size?: "sm" | "card" | "md" | "lg";
  caption?: string;
  /** Raise the initial clear of a name laid over the lower part of the card. */
  lifted?: boolean;
}) {
  const [a, b] = toneFor(name);
  const initial = name.trim().slice(0, 1).toUpperCase() || "·";
  const glyph =
    size === "lg"
      ? "text-[9rem] md:text-[12rem]"
      : size === "sm"
        ? "text-3xl"
        : size === "card"
          ? "text-[4.5rem] md:text-[5.5rem]"
          : "text-[5.5rem] md:text-[7rem]";
  return (
    <div
      className={`portrait-placeholder absolute inset-0 grain flex items-center justify-center ${size === "sm" || size === "card" ? "" : "frame-inset"} ${lifted ? "pb-[30%]" : ""}`}
      style={{
        backgroundImage: `radial-gradient(90% 55% at 50% 42%, rgb(196 165 107 / 0.10), transparent 70%), radial-gradient(120% 70% at 50% 18%, rgb(238 233 225 / 0.06), transparent 60%), linear-gradient(172deg, ${a} 0%, ${b} 100%)`,
      }}
      aria-hidden={caption ? undefined : true}
    >
      <span
        className={`serif italic font-light leading-none text-gold-metal opacity-40 select-none ${glyph}`}
        aria-hidden="true"
      >
        {initial}
      </span>
      {caption && (
        <span className="placeholder-caption absolute bottom-6 inset-x-6 flex items-center gap-3 meta text-brand-2/70 whitespace-nowrap">
          <span className="h-px w-6 shrink-0 bg-brand/40" aria-hidden="true" />
          {caption}
        </span>
      )}
    </div>
  );
}

/** Back-compat alias (earlier code imported ProfileMonogram). */
export function ProfileMonogram(props: { name: string; size?: "md" | "lg"; caption?: string }) {
  return <PortraitPlaceholder {...props} />;
}

/* -------------------------------------------------------------------------- */
/* Availability                                                                */
/* -------------------------------------------------------------------------- */

/** Discreet availability: small dot + text, never a loud pill. */
export function AvailabilityMark({
  value,
  className = "",
}: {
  value: Availability;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <span
        className={`w-1.5 h-1.5 rounded-full shrink-0 ${AVAILABILITY_TONE[value]}`}
        aria-hidden="true"
      />
      {t(`avail.${value}` as const)}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Card                                                                        */
/* -------------------------------------------------------------------------- */

/** Layout-matched placeholder for a grid ProfileCard (same ratio → no CLS). */
/** Short city names for the compact grid card (full names everywhere else). */
const SHORT_CITY: Record<string, Record<string, string>> = {
  ru: { "saint-petersburg": "СПб" },
  en: { "saint-petersburg": "St Petersburg" },
};

export function ProfileCardSkeleton() {
  return (
    // Grid cards carry their name over the photo, so no text rows below.
    <div aria-hidden="true">
      <div className="aspect-[3/4] skeleton-luxe rounded-[0.9rem]" />
    </div>
  );
}

/** How the catalogue lays cards out (see the view switch on /profiles). */
export type CardLayout = "grid" | "large" | "list";

export function ProfileCard({
  profile,
  index = 0,
  priority = false,
  sizes = "(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 50vw",
  headingLevel = "h3",
  layout = "grid",
  recommendationReason,
  date,
}: {
  profile: ProfileRow;
  index?: number;
  /** Day picked in the catalogue's date filter; the profile opens with it chosen. */
  date?: string;
  /** Eager-load the image (first row above the fold). */
  priority?: boolean;
  sizes?: string;
  /** Card title level: h2 where the grid sits directly under the page h1. */
  headingLevel?: "h2" | "h3";
  /** grid: compact portrait card · large: big portrait with intro · list: row with thumbnail. */
  layout?: CardLayout;
  /** A short, cautious explanation shown only for personalised ordering. */
  recommendationReason?: string;
}) {
  const Heading = headingLevel;
  const { t, locale } = useI18n();
  const compact = layout !== "list" && layout !== "large";
  // A half-width card has room for the city and height only with short names:
  // "Санкт-Петербург · 168 см" used to end in "…" before the height.
  const city = profileCitySlugs(profile)
    .map((slug) => (compact && SHORT_CITY[locale]?.[slug]) || cityLabel(slug, locale))
    .join(" · ");
  // Height next to the city: the one parameter guests compare first.
  const height =
    profile.heightCm && profile.heightCm >= 140 && profile.heightCm <= 210
      ? `${profile.heightCm} ${checksCopy(locale).cm}`
      : "";
  const place = [city, height].filter(Boolean).join(" · ");
  const eager = priority || index < 2;
  const list = layout === "list";
  const large = layout === "large";
  const langs = profile.languages
    .slice(0, list || large ? 4 : 3)
    .map((l) => languageLabel(l, locale))
    .join(", ");
  const imgSizes = list ? "(min-width: 640px) 160px, 112px" : sizes;

  return (
    <Reveal
      delay={Math.min((index % 4) * 0.06, 0.24)}
      y={14}
      className={`relative ${list ? "border-b border-line" : ""}`}
    >
      <Link
        to="/profiles/$id"
        params={{ id: profile.id }}
        search={(prev) => ({
          ...(typeof prev.lang === "string" ? { lang: prev.lang } : {}),
          ...(date ? { date } : {}),
        })}
        onClick={() => haptic.tap()}
        className={`group focus-visible:outline-offset-4 ${list ? "flex gap-4 sm:gap-6 py-4 sm:py-5 pe-12" : "block"}`}
      >
        <div
          className={`frame [--frame-r:0.9rem] shadow-[var(--edge-light),var(--shadow-md)] ${large ? "aspect-[4/5]" : "aspect-[3/4]"} ${list ? "w-28 sm:w-40 shrink-0" : ""} ${profile.heroImageUrl ? `frame-inset frame-hover ${list ? "[--frame-inset:0.375rem]" : ""}` : ""}`}
        >
          {profile.heroImageUrl ? (
            <img
              {...fadeIn}
              src={photoSrc(profile.heroImageUrl, large ? 960 : 480)}
              srcSet={photoSrcSet(profile.heroImageUrl)}
              alt=""
              loading={eager ? "eager" : "lazy"}
              fetchPriority={priority ? "high" : "auto"}
              decoding="async"
              sizes={imgSizes}
              width={600}
              height={800}
              className="absolute inset-0 w-full h-full object-cover object-[50%_28%] img-zoom group-hover:scale-[1.03]"
            />
          ) : (
            // Grid cards carry the name and status over the portrait, so the
            // placeholder drops its inner frame and caption, which ran into them.
            <PortraitPlaceholder
              name={profile.name}
              size={list ? "sm" : large ? "lg" : "card"}
              caption={large ? t("profile.photoSoon") : undefined}
              lifted={!list && !large}
            />
          )}
          {/* Grid card: editorial overlay — the name and status sit over the
              photo on a gradient scrim, the way modern luxury apps present a
              portrait. List and large layouts keep their text block below. */}
          {!list && !large && (
            <div className="absolute inset-x-0 bottom-0 z-[2] p-4 md:p-5 pt-12 md:pt-12 bg-gradient-to-t from-black/85 via-black/35 to-transparent">
              <Heading className="serif text-white leading-tight text-[1.2rem] sm:text-[1.4rem] md:text-2xl truncate drop-shadow-sm">
                {profile.closed && (
                  <Lock
                    className="inline w-3.5 h-3.5 me-1.5 text-brand-2 align-[0.05em]"
                    strokeWidth={1.5}
                    aria-label={t("premium.badge")}
                  />
                )}
                {profile.name}
                <span className="sr-only">, </span>
                <span className="ms-2 font-sans text-sm text-white/65 tabular-nums align-[0.15em] [unicode-bidi:isolate]">
                  {profile.age}
                </span>
              </Heading>
              <p className="mt-1 text-[12.5px] text-white/75 truncate">
                {place}
                {langs && <span className="hidden sm:inline"> · {langs}</span>}
              </p>
              <p className="mt-2 text-[12px] text-white/85 flex flex-wrap items-center gap-x-3 gap-y-1">
                <AvailabilityMark value={profile.availability} />
                {profile.priceGuide && (
                  <span className="text-white tabular-nums [unicode-bidi:isolate]">
                    {priceGuideShort(profile.priceGuide, locale)}
                  </span>
                )}
                {videoFresh(profile.checks?.videoAt) && (
                  <span className="inline-flex items-center gap-1 text-brand-2">
                    <Video className="w-3 h-3" strokeWidth={1.8} aria-hidden="true" />
                    {checksCopy(locale).card}
                  </span>
                )}
                {profile.checks?.photosUnique && (
                  <span
                    className="inline-flex items-center gap-1 text-brand-2"
                    title={checksCopy(locale).photos}
                  >
                    <Check className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                    {checksCopy(locale).photosCard}
                    <span className="sr-only">: {checksCopy(locale).photos}</span>
                  </span>
                )}
              </p>
              {recommendationReason && (
                <p className="mt-1.5 text-[11px] leading-relaxed text-brand-2/90">
                  {recommendationReason}
                </p>
              )}
            </div>
          )}
        </div>

        {(list || large) && (
          <div
            className={
              list ? "min-w-0 flex-1 flex flex-col justify-center" : large ? "pt-4" : "pt-3.5"
            }
          >
            <Heading
              className={`serif leading-tight text-ink truncate transition-colors duration-700 group-hover:text-brand-2 ${large ? "text-[1.75rem] md:text-[2rem]" : list ? "text-[1.5rem] md:text-[1.75rem]" : "text-[1.375rem] md:text-2xl"}`}
            >
              {profile.closed && (
                <Lock
                  className="inline w-3.5 h-3.5 me-1.5 text-brand align-[0.05em]"
                  strokeWidth={1.5}
                  aria-label={t("premium.badge")}
                />
              )}
              {profile.name}
              <span className="sr-only">, </span>
              <span className="ms-2 font-sans text-sm text-ink-muted tabular-nums align-[0.15em] [unicode-bidi:isolate]">
                {profile.age}
              </span>
            </Heading>
            <p className={`mt-1 text-[13px] text-ink-muted ${list ? "line-clamp-2" : "truncate"}`}>
              {place}
              {langs && <span className={list || large ? "" : "hidden sm:inline"}> · {langs}</span>}
            </p>
            {(large || list) && profile.shortIntro && (
              <p
                dir="auto"
                className={`serif italic font-light text-ink-2 ${large ? "mt-2.5 text-[1.0625rem] leading-snug line-clamp-2" : "mt-2 text-[0.9375rem] leading-snug line-clamp-2 max-sm:hidden"}`}
              >
                {profile.shortIntro}
              </p>
            )}
            <p className="mt-1.5 text-[12px] text-ink-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <AvailabilityMark value={profile.availability} />
              {profile.priceGuide && (
                <span className="text-ink tabular-nums [unicode-bidi:isolate]">
                  {priceGuideShort(profile.priceGuide, locale)}
                </span>
              )}
              {profile.travelAvailable && (
                <span className="text-ink-muted">{t("common.travels")}</span>
              )}
              {ownerKindLabel(profile.ownerKind, locale) && (
                <span className="text-ink-muted">{ownerKindLabel(profile.ownerKind, locale)}</span>
              )}
              {videoFresh(profile.checks?.videoAt) && (
                <span className="inline-flex items-center gap-1 text-brand">
                  <Video className="w-3 h-3" strokeWidth={1.8} aria-hidden="true" />
                  {checksCopy(locale).card}
                </span>
              )}
              {profile.checks?.photosUnique && (
                <span
                  className="inline-flex items-center gap-1 text-brand"
                  title={checksCopy(locale).photos}
                >
                  <Check className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                  {checksCopy(locale).photosCard}
                  <span className="sr-only">: {checksCopy(locale).photos}</span>
                </span>
              )}
            </p>
            {recommendationReason && (
              <p className="mt-1 text-[11px] leading-relaxed text-brand/80">
                {recommendationReason}
              </p>
            )}
          </div>
        )}
      </Link>
      {/* Outside the link: a button may not be nested inside an <a>. */}
      <FavoriteButton
        id={profile.id}
        variant="overlay"
        className={`absolute z-[3] ${list ? "top-1/2 -translate-y-1/2 end-0" : "top-4 end-4"}`}
      />
    </Reveal>
  );
}
