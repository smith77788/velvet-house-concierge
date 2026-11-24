import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useLiveCities } from "@/lib/live-cities";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Check, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { RequestMission } from "@/components/site/RequestMission";
import { useI18n } from "@/lib/i18n";
import { haptic, launchContext, useMainButton } from "@/lib/telegram";
import { BRAND, localeFromSearch } from "@/lib/site";
import { cityName } from "@/lib/cities";
import { useCatalogWithClosed } from "@/lib/useClosedCatalog";
import { addDays, nextSaturday, todayKey } from "@/lib/calendar";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-group";
import { countMatches, type MatchIntent } from "@/lib/match-intent";
import { DEFAULT_PROFILE_SERVICES } from "@/lib/profile-services";
import { serviceCatalogQuery } from "@/lib/useCatalog";
import { SmartAvailabilityGraph } from "@/components/site/SmartAvailabilityGraph";
import { IntentCapsuleOnboarding } from "@/components/site/IntentCapsuleOnboarding";
import { useAppBack } from "@/lib/use-app-back";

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
    showFits: (n: number) => (n > 0 ? `Смотреть анкеты · ${n}` : "Анкет пока нет"),
    fits: "Подходит сейчас",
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
    routeHint:
      "One request can include several cities and dates. The concierge confirms transfers and windows.",
    addCity: "Add a city",
    removeCity: "Remove city",
    noServices: "No required services",
    anyCity: "Any city",
    showFits: (n: number) => (n > 0 ? `View profiles · ${n}` : "No profiles yet"),
    fits: "Matching now",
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
    showFits: (n: number) => (n > 0 ? `عرض الملفات · ${n}` : "لا توجد ملفات بعد"),
    fits: "مطابق الآن",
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
  useAppBack(() => nav({ to: "/" }));
  const { profiles, isLoading } = useCatalogWithClosed();
  const serviceCatalog = useQuery(serviceCatalogQuery);
  const [intent, setIntent] = useState<MatchIntent>({
    city: "all",
    date: "",
    budget: "",
    services: [],
    legs: [],
  });
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(todayKey()), []);
  const onCityReady = useCallback((city: string) => {
    setIntent((state) => (state.city === "all" ? { ...state, city } : state));
  }, []);
  const counts = useMemo(() => countMatches(profiles, intent), [profiles, intent]);

  // Live answer to "how many fit?" while the guest is still choosing: the
  // Telegram MainButton in the Mini App, a slim bottom bar in a browser.
  const fitCount = counts.here > 0 ? counts.here : counts.travel;
  const matchSearch = {
    city: intent.city !== "all" ? intent.city : undefined,
    date: intent.date || undefined,
  };
  const [inTelegram, setInTelegram] = useState<boolean | null>(null);
  useEffect(() => setInTelegram(launchContext() === "telegram"), []);
  useMainButton(
    T.showFits(fitCount),
    () => {
      haptic.tap();
      void nav({ to: "/profiles", search: matchSearch as never });
    },
    { visible: inTelegram === true && !isLoading, active: fitCount > 0 },
  );

  const liveCityList = useLiveCities(intent.city, ...(intent.legs ?? []).map((leg) => leg.city));
  const cities: Option[] = [
    { value: "all", label: T.anyCity },
    ...liveCityList.map((c) => ({ value: c.slug, label: cityName(c.slug, locale) })),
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
  const routeLegs = [
    ...(intent.city !== "all" && intent.date ? [{ city: intent.city, date: intent.date }] : []),
    ...(intent.legs ?? []).filter((leg) => leg.city && leg.date),
  ];

  return (
    <section className="container-page pt-8 md:pt-16 pb-16 max-lg:pb-32 max-w-3xl">
      <SectionTitle
        as="h1"
        size="lg"
        eyebrow={T.eyebrow}
        icon={<Sparkles strokeWidth={1.5} />}
        title={T.title}
        rule={false}
      >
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
              <div
                key={`${index}-${leg.city}`}
                className="grid gap-2 sm:grid-cols-[1fr_10rem_auto]"
              >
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
                  {liveCityList.map((city) => (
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

      <SmartAvailabilityGraph profiles={profiles} legs={routeLegs} />

      <RequestMission
        intent={intent}
        isLoading={isLoading}
        hereCount={counts.here}
        travelCount={counts.travel}
      />

      {/* The saved brief is an extra, after the questions rather than before. */}
      <IntentCapsuleOnboarding onCityReady={onCityReady} />

      {inTelegram === false && !isLoading && (
        <div
          data-bottom-bar
          className="lg:hidden fixed inset-x-0 bottom-0 z-40 surface-solid border-t border-line cta-safe"
        >
          <div className="container-page pt-3 flex items-center gap-4">
            <p className="min-w-0 flex-1 text-[13px] text-ink-muted" aria-live="polite">
              {T.fits}: <span className="text-ink tabular-nums">{fitCount}</span>
            </p>
            {fitCount > 0 && (
              <Link
                to="/profiles"
                search={matchSearch as never}
                onClick={() => haptic.tap()}
                className="btn-primary btn-compact"
              >
                {T.showFits(fitCount)}
              </Link>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
