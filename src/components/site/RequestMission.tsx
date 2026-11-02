import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, Circle, LoaderCircle, Plane, Sparkles, UsersRound } from "lucide-react";
import { haptic } from "@/lib/telegram";
import { useI18n } from "@/lib/i18n";
import {
  deriveRequestMission,
  intentToConciergeSearch,
  type RequestMissionInput,
  type RequestMissionState,
} from "@/lib/request-mission";

const COPY = {
  ru: {
    label: "Как это работает",
    title: "Один запрос вместо долгого поиска",
    intro:
      "Мы покажем, кто подходит, а консьерж получит ваш запрос целиком: повторять ничего не придётся.",
    draft: "Добавьте город, дату или пожелание — запрос соберётся в один понятный бриф.",
    checking: "Смотрим, кто подходит. Это ещё не подтверждение: его даст консьерж.",
    routeIncomplete:
      "Укажите город и дату для каждой части маршрута, чтобы консьерж увидел его целиком.",
    ready: "Есть совпадения. Можно открыть их или сразу передать задачу консьержу.",
    concierge: "Запрос готов. Консьерж проверит, кто свободен, и вернётся с условиями.",
    intent: "Пожелания",
    signal: "Подходящие анкеты",
    request: "Запрос консьержу",
    current: "Сейчас",
    capture: "расскажите, что вам нужно",
    scan: "ищем подходящие анкеты",
    completeRoute: "допишите маршрут",
    handoff: "можно передать запрос консьержу",
    requestAction: "Передать консьержу",
    profilesAction: "Открыть совпадения",
    travel: (n: number) => `Готовы приехать из других городов: ${n}`,
    here: (n: number) => `Подходящих анкет: ${n}`,
    noProfiles: "Точных совпадений пока нет, но консьерж всё равно поможет: передайте ему запрос.",
    loading: "Считаем…",
  },
  en: {
    label: "How it works",
    title: "One request instead of a long search",
    intro:
      "We show who fits, and the concierge receives your whole request, so you never repeat yourself.",
    draft: "Add a city, date or preference and the request will become one clear brief.",
    checking: "Looking for who fits. This is not a confirmation yet: the concierge gives that.",
    routeIncomplete:
      "Add a city and date for every part of the route so the concierge sees all of it.",
    ready: "There are matches. Open them or hand the task to the concierge now.",
    concierge:
      "Your request is ready. The concierge will check who is free and come back with terms.",
    intent: "Preferences",
    signal: "Matching profiles",
    request: "Concierge request",
    current: "Now",
    capture: "tell us what you need",
    scan: "finding matching profiles",
    completeRoute: "finish the route",
    handoff: "ready to send to the concierge",
    requestAction: "Send to concierge",
    profilesAction: "Open matches",
    travel: (n: number) => `Ready to travel from other cities: ${n}`,
    here: (n: number) => `Matching profiles: ${n}`,
    noProfiles: "No exact matches yet, but the concierge can still help: send them your request.",
    loading: "Counting…",
  },
  ar: {
    label: "مسار الطلب",
    title: "طلب واحد بدلاً من التجول في الكتالوج",
    intro: "نعرض لك من يناسبك، ويتلقى الكونسيرج طلبك كاملاً دون أن تكرره.",
    draft: "أضف مدينة أو تاريخاً أو تفضيلاً ليصبح الطلب موجزاً واضحاً.",
    checking: "نبحث عمن يناسبك. هذا ليس تأكيداً بعد: يؤكده الكونسيرج.",
    routeIncomplete: "أكمل المدينة والتاريخ لكل فترة قبل إرسال المسار.",
    ready: "توجد مطابقات. افتحها أو أرسل المهمة إلى الكونسيرج الآن.",
    concierge: "السياق جاهز. سيتحقق الكونسيرج من التوفر الحقيقي ويعود بالشروط.",
    intent: "النية",
    signal: "الملفات المطابقة",
    request: "طلب الكونسيرج",
    current: "العملية الحالية",
    capture: "اجمع التفضيلات الأولية",
    scan: "احسب الملفات المطابقة",
    completeRoute: "أكمل المسار",
    handoff: "أرسل موجزاً واحداً",
    requestAction: "إرسال إلى الكونسيرج",
    profilesAction: "فتح المطابقات",
    travel: (n: number) => `مستعدات للسفر من مدن أخرى: ${n}`,
    here: (n: number) => `الملفات المطابقة: ${n}`,
    noProfiles: "لا توجد مطابقات دقيقة بعد، لكن الكونسيرج سيساعدك: أرسل إليه طلبك.",
    loading: "جارٍ الحساب…",
  },
};

type MissionCopy = (typeof COPY)[keyof typeof COPY];

function stateText(state: RequestMissionState, T: MissionCopy): string {
  if (state === "draft") return T.draft;
  if (state === "checking") return T.checking;
  if (state === "route_incomplete") return T.routeIncomplete;
  if (state === "ready") return T.ready;
  return T.concierge;
}

export function RequestMission(props: RequestMissionInput) {
  const { locale } = useI18n();
  const T = COPY[locale as keyof typeof COPY] ?? COPY.en;
  const mission = deriveRequestMission(props);
  const operationLabel =
    mission.operation === "capture_intent"
      ? T.capture
      : mission.operation === "scan_catalog"
        ? T.scan
        : mission.operation === "complete_route"
          ? T.completeRoute
          : T.handoff;
  const profileSearch = {
    city: props.intent.city !== "all" ? props.intent.city : undefined,
    date: props.intent.date || undefined,
  };

  return (
    <section
      className="svc-card mt-10 overflow-hidden border-brand/20 bg-brand-tint/10 p-5 md:p-7"
      aria-label={T.label}
      data-mission-state={mission.state}
    >
      <div className="flex items-start gap-3">
        <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
        <div className="min-w-0">
          <p className="meta text-brand-2">{T.label}</p>
          <h2 className="serif mt-1 text-2xl text-ink md:text-3xl">{T.title}</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-2">{T.intro}</p>
        </div>
      </div>

      <ol className="mt-6 grid gap-2 sm:grid-cols-3" aria-label={T.label}>
        {mission.steps.map((step, index) => {
          const label =
            step.id === "intent" ? T.intent : step.id === "signal" ? T.signal : T.request;
          return (
            <li
              key={step.id}
              className="flex items-center gap-2 border border-line rounded-xl bg-paper/60 px-3 py-3 text-xs text-ink-2"
              data-step-state={step.state}
            >
              {step.state === "complete" ? (
                <Check className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
              ) : step.state === "active" ? (
                <LoaderCircle
                  className="h-4 w-4 shrink-0 animate-spin text-brand"
                  aria-hidden="true"
                />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
              )}
              <span>
                <span className="block text-[10px] uppercase tracking-[0.16em] text-ink-muted">
                  0{index + 1}
                </span>
                {label}
              </span>
            </li>
          );
        })}
      </ol>

      <div className="mt-6 border-t border-line pt-5" aria-live="polite">
        <p className="text-sm leading-relaxed text-ink-2">{stateText(mission.state, T)}</p>
        <p className="mt-2 text-xs text-ink-muted">
          {T.current}: <span className="text-ink-2">{operationLabel}</span>
        </p>
        {mission.canShowCatalog ? (
          <p className="mt-2 inline-flex items-center gap-2 text-xs text-ink-muted">
            {props.travelCount > 0 && props.hereCount === 0 ? (
              <>
                <Plane className="h-3.5 w-3.5" aria-hidden="true" />
                {T.travel(props.travelCount)}
              </>
            ) : (
              <>
                <UsersRound className="h-3.5 w-3.5" aria-hidden="true" />
                {T.here(props.hereCount)}
              </>
            )}
          </p>
        ) : (
          <p className="mt-2 text-xs text-ink-muted">{T.noProfiles}</p>
        )}
      </div>

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        {mission.canOpenRequest ? (
          <Link
            to="/contact"
            search={intentToConciergeSearch(props.intent)}
            className="btn-primary w-full sm:w-auto"
            onClick={() => haptic.tap()}
          >
            {T.requestAction}
            <ArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          </Link>
        ) : (
          <button type="button" className="btn-primary w-full sm:w-auto" disabled>
            {mission.state === "checking" ? T.loading : T.requestAction}
          </button>
        )}
        {mission.canShowCatalog && (
          <Link
            to="/profiles"
            search={profileSearch}
            className="btn-secondary w-full sm:w-auto"
            onClick={() => haptic.tap()}
          >
            {T.profilesAction}
          </Link>
        )}
      </div>
    </section>
  );
}
