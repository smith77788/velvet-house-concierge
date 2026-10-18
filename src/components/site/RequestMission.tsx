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
    label: "Маршрут запроса",
    title: "Один запрос вместо блуждания по каталогу",
    intro: "Система показывает текущий сигнал, а затем передаёт тот же контекст консьержу.",
    draft: "Добавьте город, дату или пожелание — запрос соберётся в один понятный бриф.",
    checking: "Проверяем сигнал каталога. Это не подтверждение наличия.",
    routeIncomplete:
      "Заполните город и дату каждого интервала, чтобы передать маршрут без потери контекста.",
    ready: "Есть совпадения. Можно открыть их или сразу передать задачу консьержу.",
    concierge: "Контекст готов. Консьерж проверит реальную доступность и вернётся с условиями.",
    intent: "Намерение",
    signal: "Сигнал каталога",
    request: "Запрос консьержу",
    current: "Текущая операция",
    capture: "Соберите исходные пожелания",
    scan: "Считаем подходящие анкеты",
    completeRoute: "Завершите маршрут",
    handoff: "Передайте единый бриф",
    requestAction: "Передать консьержу",
    profilesAction: "Открыть совпадения",
    travel: (n: number) => `Готовы приехать из других городов: ${n}`,
    here: (n: number) => `Подходящих анкет: ${n}`,
    noProfiles: "Прямого сигнала нет — запрос всё равно можно передать консьержу.",
    loading: "Считаем…",
  },
  en: {
    label: "Request journey",
    title: "One request instead of catalogue wandering",
    intro: "The app shows the current signal, then hands the same context to the concierge.",
    draft: "Add a city, date or preference and the request will become one clear brief.",
    checking: "Checking the catalogue signal. This is not availability confirmation.",
    routeIncomplete: "Complete the city and date for every leg before handing off the route.",
    ready: "There are matches. Open them or hand the task to the concierge now.",
    concierge:
      "The context is ready. The concierge will verify real availability and return with terms.",
    intent: "Intent",
    signal: "Catalogue signal",
    request: "Concierge request",
    current: "Current operation",
    capture: "Collect the initial preferences",
    scan: "Count matching profiles",
    completeRoute: "Complete the route",
    handoff: "Hand off one brief",
    requestAction: "Send to concierge",
    profilesAction: "Open matches",
    travel: (n: number) => `Ready to travel from other cities: ${n}`,
    here: (n: number) => `Matching profiles: ${n}`,
    noProfiles: "There is no direct signal — you can still send the request to the concierge.",
    loading: "Counting…",
  },
  ar: {
    label: "مسار الطلب",
    title: "طلب واحد بدلاً من التجول في الكتالوج",
    intro: "يعرض التطبيق الإشارة الحالية ثم يرسل السياق نفسه إلى الكونسيرج.",
    draft: "أضف مدينة أو تاريخاً أو تفضيلاً ليصبح الطلب موجزاً واضحاً.",
    checking: "نتحقق من إشارة الكتالوج. هذا ليس تأكيداً للتوفر.",
    routeIncomplete: "أكمل المدينة والتاريخ لكل فترة قبل إرسال المسار.",
    ready: "توجد مطابقات. افتحها أو أرسل المهمة إلى الكونسيرج الآن.",
    concierge: "السياق جاهز. سيتحقق الكونسيرج من التوفر الحقيقي ويعود بالشروط.",
    intent: "النية",
    signal: "إشارة الكتالوج",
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
    noProfiles: "لا توجد إشارة مباشرة — يمكنك مع ذلك إرسال الطلب إلى الكونسيرج.",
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
              className="flex items-center gap-2 border border-line bg-paper/60 px-3 py-3 text-xs text-ink-2"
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
