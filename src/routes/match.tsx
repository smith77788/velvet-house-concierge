import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CalendarDays, Check, Plane, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { useI18n } from "@/lib/i18n";
import { haptic, useBackButton } from "@/lib/telegram";
import { BRAND, localeFromSearch } from "@/lib/site";
import { CITIES, cityName } from "@/lib/cities";
import { useCatalogWithClosed } from "@/lib/useClosedCatalog";
import { addDays, nextSaturday, todayKey } from "@/lib/calendar";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-group";
import { countMatches, intentToSearch, type MatchIntent } from "@/lib/match-intent";
import { DEFAULT_PROFILE_SERVICES } from "@/lib/profile-services";
import { fetchServiceCatalog } from "@/lib/catalog.server";

const TXT = {
  ru: {
    eyebrow: "Подбор за 30 секунд",
    title: "Четыре ответа — и выбор готов",
    lede: "Укажите город, дату, ориентир по бюджету и обязательные услуги. Язык общения уточнять не нужно.",
    city: "Город",
    date: "Дата",
    budget: "Предположительный бюджет",
    budgetPlaceholder: "Например, до 50 000 ₽",
    services: "Обязательные услуги",
    servicesHint: "Можно выбрать несколько",
    route: "Маршрут по городам",
    routeHint: "Один запрос — несколько городов и дат. Менеджер подтвердит переезд и окна.",
    addCity: "Добавить город",
    removeCity: "Убрать город",
    noServices: "Без обязательных услуг",
    anyCity: "Любой город",
    today: "Сегодня",
    tomorrow: "Завтра",
    weekend: "В выходные",
    show: (n: number) => `Показать анкеты: ${n}`,
    showDated: "Показать свободных",
    none: "В этом городе сейчас нет подходящих анкет.",
    travel: (n: number) => `Готовы приехать из других городов: ${n}`,
    concierge: "Попросить консьержа подобрать",
    dateNote: "Свободную дату проверим по календарю в каталоге.",
  },
  en: {
    eyebrow: "Match in 30 seconds",
    title: "Four answers to a shortlist",
    lede: "Tell us the city, date, budget range and required services. We do not need to ask your language.",
    city: "City",
    date: "Date",
    budget: "Approximate budget",
    budgetPlaceholder: "For example, up to $700",
    services: "Required services",
    servicesHint: "You can choose more than one",
    route: "Multi-city route",
    routeHint: "One request can include several cities and dates. The concierge confirms transfers and windows.",
    addCity: "Add a city",
    removeCity: "Remove city",
    noServices: "No required services",
    anyCity: "Any city",
    today: "Today",
    tomorrow: "Tomorrow",
    weekend: "This weekend",
    show: (n: number) => `Show ${n} ${n === 1 ? "profile" : "profiles"}`,
    showDated: "Show who is free",
    none: "No matching profiles in this city right now.",
    travel: (n: number) => `Ready to travel from other cities: ${n}`,
    concierge: "Ask the concierge to choose",
    dateNote: "The catalogue checks availability for your date.",
  },
  ar: {
    eyebrow: "اختيار في 30 ثانية",
    title: "أربع إجابات وتجهز القائمة",
    lede: "اختر المدينة والتاريخ والميزانية التقريبية والخدمات المطلوبة. لا نحتاج إلى سؤالك عن اللغة.",
    city: "المدينة",
    date: "التاريخ",
    budget: "الميزانية التقريبية",
    budgetPlaceholder: "مثلاً حتى 700 دولار",
    services: "الخدمات المطلوبة",
    servicesHint: "يمكن اختيار أكثر من خدمة",
    route: "مسار متعدد المدن",
    routeHint: "يمكن أن يجمع طلب واحد عدة مدن وتواريخ. يؤكد الكونسيرج التنقل والنوافذ.",
    addCity: "إضافة مدينة",
    removeCity: "إزالة المدينة",
    noServices: "لا توجد خدمات إلزامية",
    anyCity: "أي مدينة",
    today: "اليوم",
    tomorrow: "غداً",
    weekend: "في عطلة الأسبوع",
    show: (n: number) => `عرض الملفات: ${n}`,
    showDated: "عرض المتاحات",
    none: "لا توجد ملفات مناسبة في هذه المدينة الآن.",
    travel: (n: number) => `مستعدات للسفر من مدن أخرى: ${n}`,
    concierge: "اطلب من الكونسيرج الاختيار",
    dateNote: "نتحقق من التوفر في الكتالوج حسب التاريخ.",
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

function ServiceChoice({
  label,
  hint,
  emptyLabel,
  selected,
  options,
  onChange,
}: {
  label: string;
  hint: string;
  emptyLabel: string;
  selected: string[];
  options: Option[];
  onChange: (values: string[]) => void;
}) {
  return (
    <fieldset className="match-step">
      <legend className="meta text-ink-muted mb-1">{label}</legend>
      <p className="text-[13px] text-ink-muted mb-3">{hint}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        <button
          type="button"
          aria-pressed={selected.length === 0}
          onClick={() => {
            haptic.select();
            onChange([]);
          }}
          className="chip [--chip-h:2.75rem]"
        >
          {selected.length === 0 && <Check className="w-4 h-4" aria-hidden="true" />}
          {emptyLabel}
        </button>
        {options.map((o) => {
          const active = selected.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={active}
              onClick={() => {
                haptic.select();
                onChange(active ? selected.filter((v) => v !== o.value) : [...selected, o.value]);
              }}
              className="chip [--chip-h:2.75rem]"
            >
              {active && <Check className="w-4 h-4" aria-hidden="true" />}
              {o.label}
            </button>
          );
        })}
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
  const serviceCatalog = useQuery({
    queryKey: ["service-catalog"],
    queryFn: () => fetchServiceCatalog(),
    staleTime: 60_000,
  });
  const [intent, setIntent] = useState<MatchIntent>({
    city: "all",
    date: "",
    budget: "",
    services: [],
    legs: [],
  });
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(todayKey()), []);
  const counts = useMemo(() => countMatches(profiles, intent), [profiles, intent]);

  const cities: Option[] = [
    { value: "all", label: T.anyCity },
    ...CITIES.map((c) => ({ value: c.slug, label: cityName(c.slug, locale) })),
  ];
  const dateOptions: Option[] = today
    ? [
        { value: today, label: T.today },
        { value: addDays(today, 1), label: T.tomorrow },
        { value: nextSaturday(today), label: T.weekend },
      ]
    : [];
  const serviceDefinitions = serviceCatalog.data ?? DEFAULT_PROFILE_SERVICES;
  const services: Option[] = serviceDefinitions.map((service) => ({
    value: service.slug,
    label: service.title[locale === "ru" || locale === "ar" ? locale : "en"],
  }));

  const search = intentToSearch(intent);
  const dated = !!intent.date;
  const routeLegs = [
    ...(intent.city !== "all" && intent.date
      ? [{ city: intent.city, date: intent.date }]
      : []),
    ...(intent.legs ?? []).filter((leg) => leg.city && leg.date),
  ];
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
          label={T.date}
          value={intent.date}
          options={dateOptions}
          onChange={(date) => setIntent((s) => ({ ...s, date }))}
        />
        <label className="match-step block">
          <span className="sr-only">{T.date}</span>
          <div className="relative">
            <CalendarDays
              className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="date"
              value={intent.date}
              min={today ?? undefined}
              max={today ? addDays(today, 89) : undefined}
              onChange={(e) => setIntent((s) => ({ ...s, date: e.target.value }))}
              className="field w-full ps-10"
            />
          </div>
        </label>
        <fieldset className="match-step">
          <legend className="meta text-ink-muted mb-1">{T.route}</legend>
          <p className="text-[13px] text-ink-muted mb-3">{T.routeHint}</p>
          <div className="space-y-3">
            {(intent.legs ?? []).map((leg, index) => (
              <div key={`${index}-${leg.city}`} className="grid gap-2 sm:grid-cols-[1fr_10rem_auto]">
                <select
                  aria-label={`${T.city} ${index + 2}`}
                  value={leg.city}
                  onChange={(event) =>
                    setIntent((state) => ({
                      ...state,
                      legs: (state.legs ?? []).map((item, i) =>
                        i === index ? { ...item, city: event.target.value } : item,
                      ),
                    }))
                  }
                  className="field w-full"
                >
                  <option value="">{T.anyCity}</option>
                  {CITIES.map((city) => (
                    <option key={city.slug} value={city.slug}>
                      {cityName(city.slug, locale)}
                    </option>
                  ))}
                </select>
                <input
                  aria-label={`${T.date} ${index + 2}`}
                  type="date"
                  value={leg.date}
                  min={today ?? undefined}
                  max={today ? addDays(today, 89) : undefined}
                  onChange={(event) =>
                    setIntent((state) => ({
                      ...state,
                      legs: (state.legs ?? []).map((item, i) =>
                        i === index ? { ...item, date: event.target.value } : item,
                      ),
                    }))
                  }
                  className="field w-full"
                />
                <button
                  type="button"
                  className="btn-secondary min-h-11 px-3"
                  onClick={() =>
                    setIntent((state) => ({
                      ...state,
                      legs: (state.legs ?? []).filter((_, i) => i !== index),
                    }))
                  }
                  aria-label={`${T.removeCity} ${index + 2}`}
                >
                  ×
                </button>
              </div>
            ))}
            {routeLegs.length < 6 && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  setIntent((state) => ({
                    ...state,
                    legs: [...(state.legs ?? []), { city: "", date: "" }],
                  }))
                }
              >
                + {T.addCity}
              </button>
            )}
          </div>
        </fieldset>
        <label className="match-step block">
          <span className="meta text-ink-muted mb-3 block">{T.budget}</span>
          <input
            type="text"
            inputMode="decimal"
            value={intent.budget}
            onChange={(e) => setIntent((s) => ({ ...s, budget: e.target.value.slice(0, 120) }))}
            placeholder={T.budgetPlaceholder}
            className="field w-full"
          />
        </label>
        <ServiceChoice
          label={T.services}
          hint={T.servicesHint}
          emptyLabel={T.noServices}
          selected={intent.services}
          options={services}
          onChange={(services) => setIntent((s) => ({ ...s, services }))}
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
        <Link
          to="/contact"
          search={{
            city: intent.city !== "all" ? intent.city : undefined,
            date: intent.date || undefined,
            budget: intent.budget.trim() || undefined,
            services: intent.services.length ? intent.services.join(",") : undefined,
            route: routeLegs.length > 1 ? routeLegs.map((leg) => `${leg.city}:${leg.date}`).join(",") : undefined,
          }}
          onClick={() => haptic.tap()}
          className="btn-secondary w-full"
        >
          {T.concierge}
        </Link>
      </div>
    </section>
  );
}
