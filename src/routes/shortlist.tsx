import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Heart, Hourglass } from "lucide-react";
import { useEffect, useState } from "react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { ProfileCard, ProfileCardSkeleton } from "@/components/site/ProfileCard";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { BRAND, localeFromSearch } from "@/lib/site";
import { useCatalogWithClosed } from "@/lib/useClosedCatalog";
import { toggleFavorite, useFavorites } from "@/lib/favorites";
import { formatDay, todayKey } from "@/lib/calendar";
import { parseShortlist, validateShortlistSearch } from "@/lib/shortlist";
import { useAppBack } from "@/lib/use-app-back";
import { PremiumAccessPromo } from "@/components/site/PremiumAccessPromo";

// Opens a shortlist someone shared (see compare.tsx). Profiles are read from
// the same access-checked catalogue as everywhere else: a closed profile the
// viewer has no access to is simply not shown, never revealed by the link.

const TXT = {
  ru: {
    eyebrow: "Подборка",
    title: "Вам прислали подборку",
    lede: (until: string) => `Ссылка действует до ${until} включительно.`,
    expiredTitle: "Срок подборки истёк",
    expired:
      "Ссылки на подборки действуют неделю, чтобы старые списки не ходили по рукам. Попросите прислать новую или посмотрите каталог.",
    missing: (n: number) =>
      n === 1 ? "Одна анкета из подборки сейчас недоступна." : `Недоступно анкет: ${n}.`,
    none: "Анкеты из этой подборки сейчас недоступны.",
    saveAll: "Сохранить всё в избранное",
    saved: "Всё в избранном",
    ask: "Обсудить с консьержем",
    catalog: "Открыть каталог",
  },
  en: {
    eyebrow: "Shortlist",
    title: "A shortlist for you",
    lede: (until: string) => `This link works through ${until}.`,
    expiredTitle: "This shortlist has expired",
    expired:
      "Shortlist links last a week so old lists do not circulate. Ask for a fresh one or browse the catalogue.",
    missing: (n: number) =>
      n === 1
        ? "One profile from the list is unavailable now."
        : `${n} profiles are unavailable now.`,
    none: "The profiles from this shortlist are unavailable now.",
    saveAll: "Save all to favourites",
    saved: "All saved",
    ask: "Discuss with the concierge",
    catalog: "Open the catalogue",
  },
  ar: {
    eyebrow: "قائمة مختارة",
    title: "قائمة مختارة لك",
    lede: (until: string) => `يعمل هذا الرابط حتى ${until}.`,
    expiredTitle: "انتهت صلاحية القائمة",
    expired:
      "روابط القوائم صالحة لأسبوع كي لا تنتشر القوائم القديمة. اطلب رابطاً جديداً أو تصفح الكتالوج.",
    missing: (n: number) => `ملفات غير متاحة الآن: ${n}.`,
    none: "ملفات هذه القائمة غير متاحة الآن.",
    saveAll: "احفظ الكل في المفضلة",
    saved: "تم حفظ الكل",
    ask: "ناقش مع الكونسيرج",
    catalog: "افتح الكتالوج",
  },
};

export const Route = createFileRoute("/shortlist")({
  validateSearch: validateShortlistSearch,
  head: ({ match }) => ({
    meta: [
      {
        title: `${(TXT[localeFromSearch(match.search) as keyof typeof TXT] ?? TXT.en).eyebrow} — ${BRAND.name}`,
      },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: ShortlistPage,
});

function ShortlistPage() {
  const { locale } = useI18n();
  const T = TXT[locale as keyof typeof TXT] ?? TXT.en;
  const search = Route.useSearch();
  const nav = useNavigate();
  useAppBack(() => nav({ to: "/profiles" }));
  // "Today" depends on the viewer's clock: decide after mount, not on the server.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(todayKey()), []);
  const { profiles: all, isLoading } = useCatalogWithClosed();
  const favorites = useFavorites();

  if (!today) return <section className="container-page pt-8 md:pt-16 pb-16 min-h-[50vh]" />;

  const list = parseShortlist(search, today);
  const privateAccess = <PremiumAccessPromo compact />;
  if (list.expired || list.ids.length === 0) {
    return (
      <>
        <section className="container-page pt-8 md:pt-16 pb-16">
          <Hourglass className="h-7 w-7 text-brand" strokeWidth={1.25} aria-hidden="true" />
          <SectionTitle as="h1" size="lg" eyebrow={T.eyebrow} title={T.expiredTitle} rule={false}>
            {T.expired}
          </SectionTitle>
          <Link to="/profiles" onClick={() => haptic.tap()} className="btn-primary mt-8">
            {T.catalog}
            <ArrowRight className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} aria-hidden="true" />
          </Link>
          <div className="mt-8 max-w-xl">
            {privateAccess}
          </div>
        </section>
        <MoreLinks />
      </>
    );
  }

  const found = list.ids
    .map((id) => all.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => !!p && p.status !== "draft");
  const missing = list.ids.length - found.length;
  const allSaved = found.length > 0 && found.every((p) => favorites.has(p.id));

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-6">
        <SectionTitle as="h1" size="lg" eyebrow={T.eyebrow} title={T.title} rule={false}>
          {T.lede(formatDay(list.until!, locale))}
        </SectionTitle>
      </section>
      <section className="container-page pb-10">
        {isLoading && found.length === 0 ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-5 md:gap-y-8">
            {list.ids.slice(0, 4).map((id) => (
              <ProfileCardSkeleton key={id} />
            ))}
          </div>
        ) : found.length === 0 ? (
          <div>
            <p className="lede">{T.none}</p>
            <Link to="/profiles" onClick={() => haptic.tap()} className="btn-secondary mt-6">
              {T.catalog}
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-5 md:gap-y-8">
            {found.map((p, i) => (
              <ProfileCard key={p.id} profile={p} index={i} priority={i < 2} />
            ))}
          </div>
        )}
        {!isLoading && missing > 0 && found.length > 0 && (
          <p className="mt-6 text-[13px] text-ink-muted">{T.missing(missing)}</p>
        )}
        <div className="mt-8 flex flex-col sm:flex-row gap-3">
          {found.length > 0 && (
            <button
              type="button"
              disabled={allSaved}
              onClick={() => {
                haptic.success();
                for (const p of found) if (!favorites.has(p.id)) toggleFavorite(p.id);
              }}
              className="btn-secondary"
            >
              <Heart
                className={`w-4 h-4 ${allSaved ? "fill-current text-brand" : ""}`}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              {allSaved ? T.saved : T.saveAll}
            </button>
          )}
          <Link to="/contact" onClick={() => haptic.tap()} className="btn-primary">
            {T.ask}
            <ArrowRight className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} aria-hidden="true" />
          </Link>
        </div>
        <div className="mt-6 max-w-xl">
          {privateAccess}
        </div>
      </section>
      <MoreLinks />
    </>
  );
}
