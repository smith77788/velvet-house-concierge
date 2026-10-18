import { useQueries } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { CalendarClock, CircleAlert, Plane, Users } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { busyProfilesOn } from "@/lib/calendar.server";
import { formatDay } from "@/lib/calendar";
import { getInitData, haptic } from "@/lib/telegram";
import { cityName } from "@/lib/cities";
import { useI18n } from "@/lib/i18n";
import type { ProfileRow } from "@/lib/profiles";
import { buildSmartAvailabilityGraph, type SmartAvailabilityLeg } from "@/lib/smart-availability";

const COPY = {
  ru: {
    title: "Карта доступности",
    intro: "Сводка по маршруту в приложении: сначала прямые совпадения, затем варианты с поездкой.",
    direct: "В городе",
    travel: "Готовы приехать",
    busy: "Заняты по календарю",
    checking: "Проверяем календарь…",
    signal: "Календарь — ориентир. Финальное окно подтверждает консьерж.",
    unavailable: "Календарь временно недоступен — показываем только безопасный сигнал каталога.",
    open: "Открыть совпадения",
    empty: "По этому интервалу прямых или travel-вариантов пока нет.",
  },
  en: {
    title: "Availability map",
    intro: "A route summary in the app: direct matches first, then travel-ready options.",
    direct: "In city",
    travel: "Ready to travel",
    busy: "Busy on calendar",
    checking: "Checking calendar…",
    signal: "The calendar is a signal. The concierge confirms the final window.",
    unavailable:
      "The calendar is temporarily unavailable — showing only the safe catalogue signal.",
    open: "Open matches",
    empty: "There are no direct or travel options for this leg yet.",
  },
  ar: {
    title: "خريطة التوفر",
    intro: "ملخص للمسار داخل التطبيق: المطابقات المباشرة أولاً ثم الخيارات القابلة للسفر.",
    direct: "في المدينة",
    travel: "جاهزات للسفر",
    busy: "مشغولات في التقويم",
    checking: "جارٍ فحص التقويم…",
    signal: "التقويم إشارة فقط. يؤكد الكونسيرج النافذة النهائية.",
    unavailable: "التقويم غير متاح مؤقتاً — نعرض إشارة الكتالوج الآمنة فقط.",
    open: "فتح المطابقات",
    empty: "لا توجد خيارات مباشرة أو قابلة للسفر لهذا الجزء بعد.",
  },
};

export function SmartAvailabilityGraph({
  profiles,
  legs,
}: {
  profiles: readonly ProfileRow[];
  legs: readonly SmartAvailabilityLeg[];
}) {
  const { locale } = useI18n();
  const T = COPY[locale as keyof typeof COPY] ?? COPY.en;
  const normalized = legs.filter((leg) => leg.city && leg.date);
  const lookups = useQueries({
    queries: normalized.map((leg) => ({
      queryKey: ["smart-availability", leg.city, leg.date],
      queryFn: () => busyProfilesOn({ data: { day: leg.date, initData: getInitData() } }),
      staleTime: 30_000,
    })),
  });
  if (!normalized.length) return null;
  const busyByLeg = new Map<string, ReadonlySet<string>>();
  for (const [index, result] of lookups.entries()) {
    if (result.data)
      busyByLeg.set(`${normalized[index].city}:${normalized[index].date}`, new Set(result.data));
  }
  const graph = buildSmartAvailabilityGraph(profiles, normalized, busyByLeg);
  const isLoading = lookups.some((result) => result.isLoading);
  const hasUnknown = lookups.some((result) => result.isError);

  return (
    <section
      className="app-card mt-8 border-brand/20 bg-brand-tint/10 p-4 md:p-5"
      aria-labelledby="smart-availability-title"
    >
      <div className="flex items-start gap-3">
        <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
        <div className="min-w-0">
          <p className="meta text-brand-2">{T.title}</p>
          <p id="smart-availability-title" className="mt-1 text-sm leading-relaxed text-ink-2">
            {T.intro}
          </p>
        </div>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {graph.legs.map((leg) => (
          <article
            key={`${leg.city}:${leg.date}`}
            className="rounded-xl border border-line bg-paper/60 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium text-ink">
                {cityName(leg.city, locale)} · {formatDay(leg.date, locale)}
              </h3>
              {leg.calendarKnown ? (
                <CheckIcon />
              ) : (
                <CircleAlert className="h-4 w-4 text-amber-300" aria-label={T.unavailable} />
              )}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <Metric
                icon={<Users className="h-3.5 w-3.5" />}
                label={T.direct}
                value={leg.direct}
              />
              <Metric
                icon={<Plane className="h-3.5 w-3.5" />}
                label={T.travel}
                value={leg.travel}
              />
            </div>
            {leg.busy > 0 && (
              <p className="mt-2 text-[0.6875rem] text-ink-muted">
                {T.busy}: {leg.busy}
              </p>
            )}
            {leg.total === 0 && <p className="mt-3 text-xs text-ink-muted">{T.empty}</p>}
            {leg.total > 0 && (
              <Link
                to="/profiles"
                search={{ city: leg.city, date: leg.date }}
                onClick={() => haptic.tap()}
                className="mt-3 inline-flex min-h-9 items-center rounded-lg border border-line-strong px-3 text-xs font-medium text-ink-2 hover:bg-card"
              >
                {T.open}
              </Link>
            )}
          </article>
        ))}
      </div>
      <p className="mt-4 text-xs leading-relaxed text-ink-muted" aria-live="polite">
        {isLoading ? T.checking : hasUnknown ? T.unavailable : T.signal}
      </p>
    </section>
  );
}

function Metric({ icon, label, value }: { icon: ReactNode; label: string; value: number }) {
  return (
    <div className="rounded-lg border border-line px-2.5 py-2 text-ink-muted">
      <span className="flex items-center gap-1.5">
        {icon}
        {label}
      </span>
      <strong className="mt-1 block text-base text-ink">{value}</strong>
    </div>
  );
}

function CheckIcon() {
  return (
    <span
      className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-400/15 text-[10px] text-emerald-300"
      aria-label="calendar checked"
    >
      ✓
    </span>
  );
}
