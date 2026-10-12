import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { X } from "lucide-react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import { haptic, useBackButton } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { useCatalogWithClosed } from "@/lib/useClosedCatalog";
import { useFavorites } from "@/lib/favorites";
import { cityName, languageLabel } from "@/lib/cities";
import { profileCitySlugs } from "@/lib/profile-locations";
import { priceGuideLabel } from "@/lib/price-guide";
import { publicTrustLabel } from "@/lib/trust-policy";
import { photoSrc } from "@/lib/image";
import type { ProfileRow } from "@/lib/profiles";

// Side-by-side comparison of saved profiles: a guest torn between two or three
// stops scrolling back and forth and asks for one of them.

const MAX_COMPARE = 3;

const TXT = {
  ru: {
    eyebrow: "Избранное",
    title: "Сравнение анкет",
    lede: "Отмеченные сердцем анкеты рядом друг с другом. Выберите и отправьте запрос на ту, что подходит.",
    empty: "Отметьте сердцем хотя бы две анкеты, чтобы сравнить их.",
    toCatalog: "В каталог",
    city: "Город",
    age: "Возраст",
    price: "Стоимость",
    onRequest: "По запросу",
    status: "Статус",
    languages: "Языки",
    height: "Рост",
    travel: "Поездки",
    yes: "Да",
    no: "—",
    trust: "Проверка",
    request: "Отправить запрос",
    remove: "Убрать из сравнения",
    cm: "см",
  },
  en: {
    eyebrow: "Saved",
    title: "Compare profiles",
    lede: "Your saved profiles side by side. Pick one and send a request.",
    empty: "Save at least two profiles with the heart to compare them.",
    toCatalog: "Catalogue",
    city: "City",
    age: "Age",
    price: "Price",
    onRequest: "On request",
    status: "Status",
    languages: "Languages",
    height: "Height",
    travel: "Travel",
    yes: "Yes",
    no: "—",
    trust: "Review",
    request: "Send a request",
    remove: "Remove from comparison",
    cm: "cm",
  },
  ar: {
    eyebrow: "المحفوظات",
    title: "مقارنة الملفات",
    lede: "ملفاتك المحفوظة جنباً إلى جنب. اختر واحداً وأرسل طلباً.",
    empty: "احفظ ملفين على الأقل بالقلب لمقارنتهما.",
    toCatalog: "الكتالوج",
    city: "المدينة",
    age: "العمر",
    price: "السعر",
    onRequest: "عند الطلب",
    status: "الحالة",
    languages: "اللغات",
    height: "الطول",
    travel: "السفر",
    yes: "نعم",
    no: "—",
    trust: "المراجعة",
    request: "أرسل طلباً",
    remove: "إزالة من المقارنة",
    cm: "سم",
  },
} as const;

export const Route = createFileRoute("/compare")({
  head: ({ match }) =>
    seo({
      title: { ru: "Сравнение анкет", en: "Compare profiles", ar: "مقارنة الملفات" },
      description: {
        ru: "Сравните сохранённые анкеты рядом: город, стоимость, языки, статус.",
        en: "Compare saved profiles side by side: city, price, languages, status.",
        ar: "قارن الملفات المحفوظة جنباً إلى جنب.",
      },
      path: "/compare",
      locale: localeFromSearch(match.search),
      noindex: true,
    }),
  component: ComparePage,
});

function ComparePage() {
  const { t, locale } = useI18n();
  const T = TXT[locale as keyof typeof TXT] ?? TXT.en;
  const nav = useNavigate();
  useBackButton(() => nav({ to: "/profiles" }));
  const favorites = useFavorites();
  const { profiles: all } = useCatalogWithClosed();
  const picked = favorites.ids
    .map((id) => all.find((p) => p.id === id))
    .filter((p): p is ProfileRow => !!p && p.status !== "draft")
    .slice(0, MAX_COMPARE);

  if (picked.length < 2) {
    return (
      <>
        <section className="container-page pt-8 md:pt-16 pb-16">
          <SectionTitle as="h1" size="lg" eyebrow={T.eyebrow} title={T.title} rule={false}>
            {T.empty}
          </SectionTitle>
          <Link to="/profiles" className="btn-primary mt-8 inline-flex">
            {T.toCatalog}
          </Link>
        </section>
        <MoreLinks />
      </>
    );
  }

  const rows: { label: string; value: (p: ProfileRow) => string }[] = [
    {
      label: T.city,
      value: (p) =>
        profileCitySlugs(p)
          .map((c) => cityName(c, locale))
          .join(", "),
    },
    { label: T.age, value: (p) => String(p.age) },
    {
      label: T.price,
      value: (p) => (p.priceGuide ? priceGuideLabel(p.priceGuide, locale) : T.onRequest),
    },
    { label: T.status, value: (p) => t(`avail.${p.availability}` as const) },
    {
      label: T.languages,
      value: (p) => p.languages.map((l) => languageLabel(l, locale)).join(", ") || T.no,
    },
    { label: T.height, value: (p) => (p.heightCm ? `${p.heightCm} ${T.cm}` : T.no) },
    { label: T.travel, value: (p) => (p.travelAvailable ? T.yes : T.no) },
    {
      label: T.trust,
      value: (p) =>
        p.trustStatus === "unverified"
          ? T.no
          : publicTrustLabel(p.trustStatus, p.trustRole, locale as "ru" | "en" | "ar"),
    },
  ];
  const cols = { gridTemplateColumns: `5.5rem repeat(${picked.length}, minmax(8rem, 1fr))` };

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-8">
        <SectionTitle as="h1" size="lg" eyebrow={T.eyebrow} title={T.title} rule={false}>
          {T.lede}
        </SectionTitle>
      </section>

      <section className="container-page pb-8">
        <div className="overflow-x-auto -mx-4 px-4">
          <div className="grid gap-x-4 min-w-max" style={cols} role="table">
            <div role="rowgroup" className="contents">
              <div role="row" className="contents">
                <span role="columnheader" />
                {picked.map((p) => (
                  <div key={p.id} role="columnheader" className="pb-4">
                    <div className="relative">
                      <Link to="/profiles/$id" params={{ id: p.id }} onClick={() => haptic.tap()}>
                        <div className="aspect-[3/4] rounded-2xl overflow-hidden bg-paper-2 border border-line">
                          {p.heroImageUrl ? (
                            <img
                              src={photoSrc(p.heroImageUrl, 480)}
                              alt=""
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="grid place-items-center h-full serif text-[2.5rem] text-ink-muted">
                              {p.name.slice(0, 1)}
                            </span>
                          )}
                        </div>
                        <span className="mt-3 block serif text-[1.25rem] text-ink">{p.name}</span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          haptic.select();
                          favorites.toggle(p.id);
                        }}
                        aria-label={`${T.remove}: ${p.name}`}
                        className="absolute top-2 end-2 grid place-items-center w-9 h-9 rounded-full surface-solid border border-line text-ink"
                      >
                        <X className="w-4 h-4" strokeWidth={1.4} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div role="rowgroup" className="contents">
              {rows.map((r) => (
                <div key={r.label} role="row" className="contents">
                  <span
                    role="rowheader"
                    className="py-3 border-t border-line text-[12px] text-ink-muted"
                  >
                    {r.label}
                  </span>
                  {picked.map((p) => (
                    <span
                      key={p.id}
                      role="cell"
                      className="py-3 border-t border-line text-[0.875rem] text-ink [unicode-bidi:isolate]"
                    >
                      {r.value(p)}
                    </span>
                  ))}
                </div>
              ))}
              <div role="row" className="contents">
                <span role="rowheader" />
                {picked.map((p) => (
                  <span key={p.id} role="cell" className="pt-4">
                    <Link
                      to="/book/$profileId"
                      params={{ profileId: p.id }}
                      onClick={() => haptic.tap()}
                      className="btn-primary btn-compact w-full"
                    >
                      {T.request}
                    </Link>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
