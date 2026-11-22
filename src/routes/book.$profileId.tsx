import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { getProfile } from "@/lib/profiles";
import { useCatalogWithClosed } from "@/lib/useClosedCatalog";
import { cityName } from "@/lib/cities";
import { InquiryForm } from "@/components/site/InquiryForm";
import { TrustNotes } from "@/components/site/TrustNotes";
import { ReviewsTrustStrip } from "@/components/site/ReviewsTrustStrip";
import { PortraitPlaceholder } from "@/components/site/ProfileCard";
import { useI18n } from "@/lib/i18n";
import { localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";
import { track } from "@/lib/track";
import { useEffect } from "react";
import { photoSrc, photoSrcSet } from "@/lib/image";
import { isDayKey } from "@/lib/calendar";
import { useAppBack } from "@/lib/use-app-back";
import type { LocaleCode } from "@/lib/site";

/**
 * The booked profile is gone from the catalogue (hidden, deleted, or a closed
 * profile this guest cannot open): the request still goes through, and the
 * guest knows a manager will offer someone similar instead.
 */
const UNAVAILABLE: Record<LocaleCode, { title: string; text: string; browse: string }> = {
  ru: {
    title: "Эта анкета сейчас недоступна",
    text: "Заявку всё равно можно отправить: менеджер уточнит детали и предложит похожую модель на вашу дату.",
    browse: "Посмотреть каталог",
  },
  en: {
    title: "This profile is not available right now",
    text: "You can still send the request: a manager will confirm the details and suggest a similar model for your date.",
    browse: "Browse the catalogue",
  },
  ar: {
    title: "هذا الملف غير متاح حالياً",
    text: "لا يزال بإمكانك إرسال الطلب: سيؤكد المدير التفاصيل ويقترح عارضة مشابهة لموعدك.",
    browse: "تصفح الكتالوج",
  },
};

export const Route = createFileRoute("/book/$profileId")({
  head: ({ params, match }) =>
    seo({
      ...SEO_COPY.book,
      path: `/book/${params.profileId}`,
      locale: localeFromSearch(match.search),
      noindex: true,
    }),
  // A day picked in the profile's availability calendar prefills the form.
  validateSearch: (s: Record<string, unknown>): { date?: string } =>
    typeof s.date === "string" && isDayKey(s.date) ? { date: s.date } : {},
  component: BookPage,
});

function BookPage() {
  const { profileId } = Route.useParams();
  const { date } = Route.useSearch();
  const nav = useNavigate();
  const { t, locale } = useI18n();
  const { profiles, isLoading, isError } = useCatalogWithClosed();
  const profile = getProfile(profiles, profileId);
  // Decided only once both catalogues have loaded, so a closed profile does
  // not flash "unavailable" while the member's catalogue is on its way.
  // A failed load says nothing about the profile: the form simply goes on.
  const unavailable = !profile && !isLoading && !isError;
  const U = UNAVAILABLE[locale as LocaleCode] ?? UNAVAILABLE.en;

  useAppBack(() => nav({ to: "/profiles/$id", params: { id: profileId } }));
  useEffect(() => {
    track("book_open", { profileId, onceKey: `b:${profileId}` });
  }, [profileId]);

  return (
    <section className="container-page pt-8 md:pt-16 pb-20">
      <div className="grid lg:grid-cols-12 gap-x-16 gap-y-10">
        <header className="lg:col-span-5">
          <div className="lg:sticky lg:top-[calc(var(--topbar-h)+2rem)]">
            <p className="meta text-ink-muted animate-fade-up">{t("inquiry.step")}</p>
            <h1 className="mt-5 display-lg text-ink animate-fade-up delay-1">
              {t("inquiry.title")}
            </h1>
            <p className="mt-5 lede animate-fade-up delay-2">{t("inquiry.lede")}</p>

            {profile && (
              <Link
                to="/profiles/$id"
                params={{ id: profile.id }}
                className="mt-8 flex items-center gap-4 py-4 border-y border-line animate-fade-up delay-3"
              >
                <span className="frame w-14 aspect-[3/4] shrink-0">
                  {profile.heroImageUrl ? (
                    <img
                      src={photoSrc(profile.heroImageUrl, 480)}
                      alt=""
                      width={112}
                      height={150}
                      decoding="async"
                      className="absolute inset-0 w-full h-full object-cover object-[50%_28%]"
                    />
                  ) : (
                    <PortraitPlaceholder name={profile.name} size="sm" />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block serif text-[1.375rem] leading-tight text-ink truncate">
                    {profile.name}
                  </span>
                  <span className="mt-1 block text-[13px] text-ink-muted">
                    {cityName(profile.citySlug, locale)}
                  </span>
                </span>
              </Link>
            )}
            {unavailable && (
              <div role="status" className="mt-8 border-y border-line py-4 animate-fade-up delay-3">
                <p className="text-ink">{U.title}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{U.text}</p>
                <Link to="/profiles" className="mt-2 inline-block link-line text-[13px] text-ink">
                  {U.browse}
                </Link>
              </div>
            )}
            <TrustNotes className="mt-6 animate-fade-up delay-3" />
            <ReviewsTrustStrip className="mt-6 animate-fade-up delay-3" />
          </div>
        </header>

        <div className="lg:col-span-7">
          <InquiryForm
            profileId={profileId}
            profileName={profile?.name}
            citySlug={profile?.citySlug}
            initialDate={date}
            priceGuide={profile?.priceGuide}
          />
        </div>
      </div>
    </section>
  );
}
