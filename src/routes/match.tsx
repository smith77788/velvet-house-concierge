import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Plane, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { useI18n } from "@/lib/i18n";
import { haptic, useBackButton } from "@/lib/telegram";
import { BRAND, localeFromSearch } from "@/lib/site";
import { CITIES, LANGUAGES, cityName, languageLabel } from "@/lib/cities";
import { useCatalogWithClosed } from "@/lib/useClosedCatalog";
import { todayKey } from "@/lib/calendar";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-group";
import { countMatches, intentToSearch, type MatchIntent, type When } from "@/lib/match-intent";

const TXT = {
  ru: {
    eyebrow: "Подбор за 30 секунд",
    title: "Три касания — и выбор готов",
    lede: "Ответьте на три вопроса, и каталог откроется уже с нужными фильтрами. Ничего не сохраняется и не отправляется.",
    city: "Где",
    when: "Когда",
    language: "На каком языке общаться",
    any: "Не важно",
    anyCity: "Любой город",
    today: "Сегодня",
    tomorrow: "Завтра",
    weekend: "В выходные",
    show: (n: number) => `Показать анкеты: ${n}`,
    showDated: "Показать свободных",
    none: "В этом городе сейчас нет подходящих анкет.",
    travel: (n: number) => `Готовы приехать из других городов: ${n}`,
    concierge: "Попросить консьержа подобрать",
    dateNote: "Свободные даты проверим по календарю в каталоге.",
  },
  en: {
    eyebrow: "Match in 30 seconds",
    title: "Three taps to a shortlist",
    lede: "Answer three questions and the catalogue opens with the right filters. Nothing is stored or sent.",
    city: "Where",
    when: "When",
    language: "Language to speak",
    any: "Any",
    anyCity: "Any city",
    today: "Today",
    tomorrow: "Tomorrow",
    weekend: "This weekend",
    show: (n: number) => `Show ${n} ${n === 1 ? "profile" : "profiles"}`,
    showDated: "Show who is free",
    none: "No matching profiles in this city right now.",
    travel: (n: number) => `Ready to travel from other cities: ${n}`,
    concierge: "Ask the concierge to choose",
    dateNote: "Free dates are checked against the calendar in the catalogue.",
  },
  ar: {
    eyebrow: "اختيار في 30 ثانية",
    title: "ثلاث لمسات وتجهز القائمة",
    lede: "أجب عن ثلاثة أسئلة ليفتح الكتالوج بالمرشحات المناسبة. لا يُحفظ أو يُرسل أي شيء.",
    city: "أين",
    when: "متى",
    language: "لغة التواصل",
    any: "لا يهم",
    anyCity: "أي مدينة",
    today: "اليوم",
    tomorrow: "غداً",
    weekend: "في عطلة الأسبوع",
    show: (n: number) => `عرض الملفات: ${n}`,
    showDated: "عرض المتاحات",
    none: "لا توجد ملفات مناسبة في هذه المدينة الآن.",
    travel: (n: number) => `مستعدات للسفر من مدن أخرى: ${n}`,
    concierge: "اطلب من الكونسيرج الاختيار",
    dateNote: "نتحقق من الأيام المتاحة عبر التقويم في الكتالوج.",
  },
};

export const Route = createFileRoute("/match")({
  head: ({ match }) => ({
    meta: [
      {
        title: `${(TXT[localeFromSearch(match.search) as keyof typeof TXT] ?? TXT.en).eyebrow} — ${BRAND.name}`,
      },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: MatchPage,
});

type Option = { value: string; label: string };

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (v: string) => void;
}) {
  return (
    <fieldset className="match-step">
      <legend className="meta text-ink-muted mb-3">{label}</legend>
      <div
        className="flex flex-wrap gap-2"
        role="radiogroup"
        aria-label={label}
        onKeyDown={onRadioGroupKeyDown}
      >
        {options.map((o, i) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            tabIndex={radioTabIndex(
              o.value === value,
              i,
              options.some((x) => x.value === value),
            )}
            onClick={() => {
              haptic.select();
              onChange(o.value);
            }}
            className="chip [--chip-h:2.75rem]"
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function MatchPage() {
  const { locale } = useI18n();
  const T = TXT[locale as keyof typeof TXT] ?? TXT.en;
  const nav = useNavigate();
  useBackButton(() => nav({ to: "/" }));
  const { profiles, isLoading } = useCatalogWithClosed();
  const [intent, setIntent] = useState<MatchIntent>({ city: "all", when: "any", language: "all" });
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(todayKey()), []);
  const counts = useMemo(() => countMatches(profiles, intent), [profiles, intent]);

  const cities: Option[] = [
    { value: "all", label: T.anyCity },
    ...CITIES.map((c) => ({ value: c.slug, label: cityName(c.slug, locale) })),
  ];
  const whens: Option[] = (["any", "today", "tomorrow", "weekend"] as const).map((w) => ({
    value: w,
    label: w === "any" ? T.any : T[w],
  }));
  const languages: Option[] = [
    { value: "all", label: T.any },
    ...LANGUAGES.map((l) => ({ value: l, label: languageLabel(l, locale) })),
  ];

  const search = today ? intentToSearch(intent, today) : {};
  const dated = intent.when !== "any";
  const empty = !isLoading && counts.here === 0;

  return (
    <section className="container-page pt-8 md:pt-16 pb-16 max-w-3xl">
      <Sparkles className="h-6 w-6 text-brand" strokeWidth={1.25} aria-hidden="true" />
      <SectionTitle as="h1" size="lg" eyebrow={T.eyebrow} title={T.title} rule={false}>
        {T.lede}
      </SectionTitle>

      <div className="mt-8 space-y-7">
        <Choice
          label={T.city}
          value={intent.city}
          options={cities}
          onChange={(city) => setIntent((s) => ({ ...s, city }))}
        />
        <Choice
          label={T.when}
          value={intent.when}
          options={whens}
          onChange={(when) => setIntent((s) => ({ ...s, when: when as When }))}
        />
        <Choice
          label={T.language}
          value={intent.language}
          options={languages}
          onChange={(language) => setIntent((s) => ({ ...s, language }))}
        />
      </div>

      <div className="mt-10 svc-card p-5 space-y-4" aria-live="polite">
        {empty ? (
          <p className="text-[0.9375rem] text-ink-2">{T.none}</p>
        ) : (
          dated && <p className="text-[13px] text-ink-muted">{T.dateNote}</p>
        )}
        {!empty && (
          <Link
            to="/profiles"
            search={search}
            onClick={() => haptic.tap()}
            className="btn-primary w-full"
          >
            {dated || isLoading ? T.showDated : T.show(counts.here)}
            <ArrowRight className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} aria-hidden="true" />
          </Link>
        )}
        {empty && counts.travel > 0 && (
          <Link
            to="/profiles"
            search={{ ...search, city: undefined, travel: true }}
            onClick={() => haptic.tap()}
            className="btn-primary w-full"
          >
            <Plane className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
            {T.travel(counts.travel)}
          </Link>
        )}
        <Link to="/contact" onClick={() => haptic.tap()} className="btn-secondary w-full">
          {T.concierge}
        </Link>
      </div>
    </section>
  );
}
