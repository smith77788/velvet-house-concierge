import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, Bot, Check, LoaderCircle, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { cityName } from "@/lib/cities";
import { getInitData, haptic } from "@/lib/telegram";
import {
  conciergeControlTower,
  conciergeControlTowerHandoff,
} from "@/lib/concierge-control-tower.server";
import type {
  ConciergeControlTowerResult,
  ControlTowerExplanation,
} from "@/server/concierge-control-tower";
import type { SmartSearchFilters } from "@/server/smart-search";

type Locale = "ru" | "en" | "ar";

type Props = {
  query: string;
  locale: Locale;
  onApply: (filters: SmartSearchFilters) => void;
  onResult?: (result: ConciergeControlTowerResult | null) => void;
  /** Profiles the query already finds as plain text (by name, city…). */
  textMatches?: number;
};

const COPY = {
  ru: {
    eyebrow: "Умный поиск",
    ready: "Понял запрос",
    clarify: "Нужно уточнение",
    manager: "Подключим менеджера",
    deterministic: "Быстрый локальный разбор · без выдуманных результатов",
    apply: "Применить фильтры",
    handoff: "Передать менеджеру",
    sent: "Запрос передан менеджеру",
    city: "Город",
    age: "Возраст",
    language: "Язык",
    period: "Период",
    request_type: "Сценарий",
    unresolved: "Не распознано",
    unavailable: "Не удалось связаться с менеджером",
    rate_limited: "Запрос уже передан. Менеджер скоро подключится.",
    unauthorized: "Откройте Mini App из Telegram, чтобы передать запрос.",
  },
  en: {
    eyebrow: "Smart search",
    ready: "I understood the request",
    clarify: "A clarification is needed",
    manager: "A manager should review this",
    deterministic: "Fast local parsing · no invented inventory",
    apply: "Apply filters",
    handoff: "Ask a manager",
    sent: "Sent to the manager",
    city: "City",
    age: "Age",
    language: "Language",
    period: "Period",
    request_type: "Scenario",
    unresolved: "Unresolved",
    unavailable: "The manager could not be reached",
    rate_limited: "The request was already sent. A manager will follow up.",
    unauthorized: "Open the Mini App from Telegram to send this request.",
  },
  ar: {
    eyebrow: "بحث ذكي",
    ready: "فهمت الطلب",
    clarify: "نحتاج إلى توضيح",
    manager: "يجب أن يراجع المدير الطلب",
    deterministic: "تحليل محلي سريع · بلا نتائج مختلقة",
    apply: "تطبيق الفلاتر",
    handoff: "إرسال إلى المدير",
    sent: "تم إرسال الطلب إلى المدير",
    city: "المدينة",
    age: "العمر",
    language: "اللغة",
    period: "الفترة",
    request_type: "السيناريو",
    unresolved: "غير محدد",
    unavailable: "تعذر الوصول إلى المدير",
    rate_limited: "تم إرسال الطلب بالفعل. سيتابع المدير معك.",
    unauthorized: "افتح Mini App من Telegram لإرسال الطلب.",
  },
} as const;

const labels: Record<Locale, Record<ControlTowerExplanation["key"], string>> = {
  ru: {
    city: "Город",
    age: "Возраст",
    language: "Язык",
    period: "Период",
    request_type: "Сценарий",
    unresolved: "Не распознано",
  },
  en: {
    city: "City",
    age: "Age",
    language: "Language",
    period: "Period",
    request_type: "Scenario",
    unresolved: "Unresolved",
  },
  ar: {
    city: "المدينة",
    age: "العمر",
    language: "اللغة",
    period: "الفترة",
    request_type: "السيناريو",
    unresolved: "غير محدد",
  },
};

export function ConciergeControlTower({
  query,
  locale,
  onApply,
  onResult,
  textMatches = 0,
}: Props) {
  const T = COPY[locale];
  // Parse once the guest pauses, not on every keystroke: otherwise a loader
  // flickers above the results while they type.
  const [cleanQuery, setCleanQuery] = useState(() => query.trim());
  useEffect(() => {
    const next = query.trim();
    if (next === cleanQuery) return;
    const id = window.setTimeout(() => setCleanQuery(next), next ? 450 : 0);
    return () => window.clearTimeout(id);
  }, [query, cleanQuery]);
  const parsed = useQuery({
    queryKey: ["concierge-control-tower", cleanQuery, locale],
    queryFn: () =>
      conciergeControlTower({
        data: { query: cleanQuery, locale, referenceDate: new Date().toISOString() },
      }),
    enabled: cleanQuery.length >= 3,
    staleTime: 30_000,
    retry: false,
  });
  const result = parsed.data;
  useEffect(() => {
    onResult?.(result ?? null);
  }, [onResult, result]);
  const handoff = useMutation({
    mutationFn: () =>
      conciergeControlTowerHandoff({
        data: {
          initData: getInitData(),
          query: cleanQuery,
          locale,
          reason: result?.handoffReason ?? "ambiguous_terms",
          filters: result?.filters as unknown as Record<string, unknown> | undefined,
        },
      }),
    onSuccess: () => haptic.success(),
  });

  if (cleanQuery.length < 3 || (!result && !parsed.isFetching)) return null;
  // The query already finds profiles as typed (a name, say): the results speak
  // for themselves, so only a parsed set of filters is worth the space.
  if (textMatches > 0 && (parsed.isFetching || result?.status !== "ready")) return null;
  if (parsed.isFetching)
    return (
      <div className="container-page mt-4" aria-live="polite">
        <div className="flex items-center gap-2 rounded-2xl border border-line bg-paper-2/60 p-4 text-sm text-ink-muted">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          {T.eyebrow}
        </div>
      </div>
    );
  if (!result) return null;

  const title =
    result.status === "ready" ? T.ready : result.status === "clarify" ? T.clarify : T.manager;
  const explanation = result.explanations.filter((item) => item.key !== "unresolved");
  const handoffDone = handoff.data?.ok === true;
  const handoffMessage = handoffDone
    ? T.sent
    : handoff.data && !handoff.data.ok
      ? T[handoff.data.reason]
      : null;

  return (
    <section className="container-page mt-4" aria-live="polite">
      <div className="rounded-2xl border border-brand/30 bg-paper-2/70 p-4 md:p-5">
        <div className="flex items-start gap-3">
          <Bot className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="meta text-brand">{T.eyebrow}</div>
            <h2 className="mt-1 text-base font-medium text-ink">{title}</h2>
            <p className="mt-1 text-sm leading-relaxed text-ink-2">{result.reply}</p>
            <p className="mt-2 text-xs text-ink-muted">{T.deterministic}</p>
          </div>
        </div>
        {explanation.length > 0 && (
          <ul className="mt-4 flex flex-wrap gap-2" aria-label={T.eyebrow}>
            {explanation.map((item) => (
              <li key={`${item.key}:${item.value}`} className="chip [--chip-h:2.25rem]">
                <span className="text-ink-muted">{labels[locale][item.key]}:</span>&nbsp;
                {item.key === "city"
                  ? item.value
                      .split(", ")
                      .map((slug) => cityName(slug, locale))
                      .join(", ")
                  : item.value}
              </li>
            ))}
          </ul>
        )}
        {result.unresolved.length > 0 && (
          <p className="mt-3 text-xs text-ink-muted">
            {T.unresolved}: {result.unresolved.join(", ")}
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          {result.status === "ready" && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                haptic.select();
                onApply(result.filters);
              }}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              {T.apply}
            </button>
          )}
          {result.status !== "ready" && !handoffDone && (
            <button
              type="button"
              className="btn-secondary"
              disabled={handoff.isPending}
              onClick={() => handoff.mutate()}
            >
              {handoff.isPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <UserRound className="h-4 w-4" aria-hidden="true" />
              )}
              {T.handoff}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        {handoffMessage && (
          <p className="mt-3 text-xs text-ink-muted" role="status">
            {handoffMessage}
          </p>
        )}
      </div>
    </section>
  );
}
