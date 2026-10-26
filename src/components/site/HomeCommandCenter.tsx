import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Check,
  ChevronRight,
  ClipboardList,
  Heart,
  MapPin,
  MessageCircle,
  Sparkles,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cityName } from "@/lib/cities";
import { haptic } from "@/lib/telegram";
import type { LocaleCode } from "@/lib/site";

export type HomeCommandLead = {
  id: string;
  profile_name: string | null;
  city: string;
  date: string | null;
  status: string;
  /** "lost": closed because the meeting did not take place. */
  outcome?: string | null;
  created_at: string;
};

type CommandCenterInput = {
  signedIn: boolean;
  leads: readonly HomeCommandLead[];
  favoriteCount: number;
  city: string | null | undefined;
  pendingReplies: number;
};

export type HomeCommandModel = {
  mode: "start" | "reply" | "active" | "complete";
  latest: HomeCommandLead | null;
  primaryTo: "/match" | "/request-room" | "/me" | "/chats";
  secondaryTo: "/contact" | "/match" | "/me";
};

/**
 * Turn the existing member read-model into a safe next step. This deliberately
 * does not infer payment, availability or a Request Room state from a legacy
 * lead: those states belong to their own server contracts.
 */
export function getHomeCommandModel(input: CommandCenterInput): HomeCommandModel {
  const latest =
    [...input.leads].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null;
  if (!input.signedIn) {
    return { mode: "start", latest: null, primaryTo: "/match", secondaryTo: "/contact" };
  }
  if (!latest) {
    return { mode: "start", latest: null, primaryTo: "/request-room", secondaryTo: "/match" };
  }
  if (input.pendingReplies > 0) {
    return { mode: "reply", latest, primaryTo: "/chats", secondaryTo: "/me" };
  }
  if (latest.status !== "closed") {
    return { mode: "active", latest, primaryTo: "/me", secondaryTo: "/contact" };
  }
  return { mode: "complete", latest, primaryTo: "/request-room", secondaryTo: "/me" };
}

const COPY: Record<
  LocaleCode,
  {
    eyebrow: string;
    title: Record<HomeCommandModel["mode"], string>;
    description: Record<HomeCommandModel["mode"], string>;
    primary: Record<HomeCommandModel["mode"], string>;
    secondary: Record<HomeCommandModel["mode"], string>;
    saved: string;
    requests: string;
    replies: string;
    noReplies: string;
    steps: string[];
    latest: string;
    cityFallback: string;
    private: string;
    status: Record<"new" | "in_progress" | "closed" | "lost", string>;
  }
> = {
  ru: {
    eyebrow: "Ваш private desk",
    title: {
      start: "Начните с одного шага",
      reply: "У вас новый ответ",
      active: "Заявка в работе",
      complete: "Готовы к следующему сценарию?",
    },
    description: {
      start: "Соберите подбор или передайте детали консьержу — без длинных форм.",
      reply: "Консьерж уже ответил. Откройте чат, чтобы продолжить без потери контекста.",
      active: "Все детали заявки остаются в вашем кабинете. Следующий статус появится там же.",
      complete: "Ваш предыдущий запрос завершён. Можно начать новый с сохранённым контекстом.",
    },
    primary: {
      start: "Начать подбор",
      reply: "Открыть ответ",
      active: "Продолжить запрос",
      complete: "Новый запрос",
    },
    secondary: {
      start: "Собрать подбор",
      reply: "Мой кабинет",
      active: "Связаться с консьержем",
      complete: "Мой кабинет",
    },
    saved: "Сохранено",
    requests: "Запросы",
    replies: "Ответы",
    noReplies: "Нет новых",
    steps: ["Принята", "В работе", "Завершена"],
    latest: "Последний запрос",
    cityFallback: "Любой город",
    private: "Приватный контур",
    status: {
      new: "Принята",
      in_progress: "В работе",
      closed: "Завершена",
      lost: "Не состоялась",
    },
  },
  en: {
    eyebrow: "Your private desk",
    title: {
      start: "Start with one clear step",
      reply: "You have a new reply",
      active: "Your request is in progress",
      complete: "Ready for the next scenario?",
    },
    description: {
      start: "Build a shortlist or share the details with your concierge — no long forms.",
      reply: "The concierge has replied. Open the chat to continue without losing context.",
      active: "Your request details stay in your account. The next status will appear there too.",
      complete: "Your previous request is complete. Start another one with your context ready.",
    },
    primary: {
      start: "Start matching",
      reply: "Open reply",
      active: "Continue request",
      complete: "New request",
    },
    secondary: {
      start: "Build a shortlist",
      reply: "My account",
      active: "Contact concierge",
      complete: "My account",
    },
    saved: "Saved",
    requests: "Requests",
    replies: "Replies",
    noReplies: "No new ones",
    steps: ["Received", "In progress", "Completed"],
    latest: "Latest request",
    cityFallback: "Any city",
    private: "Private by design",
    status: {
      new: "Received",
      in_progress: "In progress",
      closed: "Completed",
      lost: "Did not happen",
    },
  },
  ar: {
    eyebrow: "مساحتك الخاصة",
    title: {
      start: "ابدأ بخطوة واضحة",
      reply: "لديك رد جديد",
      active: "طلبك قيد التنفيذ",
      complete: "هل أنت مستعد للخطوة التالية؟",
    },
    description: {
      start: "أنشئ قائمة مختصرة أو أرسل التفاصيل إلى الكونسيرج — بلا نماذج طويلة.",
      reply: "أرسل الكونسيرج ردًا. افتح المحادثة للمتابعة دون فقدان السياق.",
      active: "تبقى تفاصيل طلبك في حسابك، وسيظهر التحديث التالي هناك أيضًا.",
      complete: "اكتمل طلبك السابق. ابدأ طلبًا جديدًا مع سياقك المحفوظ.",
    },
    primary: {
      start: "ابدأ الاختيار",
      reply: "افتح الرد",
      active: "تابع الطلب",
      complete: "طلب جديد",
    },
    secondary: {
      start: "أنشئ قائمتك",
      reply: "حسابي",
      active: "تواصل مع الكونسيرج",
      complete: "حسابي",
    },
    saved: "محفوظ",
    requests: "الطلبات",
    replies: "الردود",
    noReplies: "لا توجد جديدة",
    steps: ["تم الاستلام", "قيد التنفيذ", "مكتمل"],
    latest: "آخر طلب",
    cityFallback: "أي مدينة",
    private: "خصوصية افتراضية",
    status: { new: "تم الاستلام", in_progress: "قيد التنفيذ", closed: "مكتمل", lost: "لم يتم" },
  },
};

function statusKey(
  status: string,
  outcome?: string | null,
): "new" | "in_progress" | "closed" | "lost" {
  if (status === "in_progress") return status;
  if (status === "closed") return outcome === "lost" ? "lost" : status;
  return "new";
}

function dateLabel(value: string | null, locale: LocaleCode): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : locale === "ar" ? "ar" : "en", {
    day: "numeric",
    month: "short",
  }).format(date);
}

export function HomeCommandCenter({
  signedIn,
  leads,
  favoriteCount,
  city,
  pendingReplies,
  embedded = false,
}: CommandCenterInput & {
  /** Rendered inside the home concierge card: no card of its own, the card's
      type and buttons, so the home screen shows one concierge surface. */
  embedded?: boolean;
}) {
  const { locale } = useI18n();
  const copy = COPY[locale];
  const model = getHomeCommandModel({ signedIn, leads, favoriteCount, city, pendingReplies });
  const latestStatus = model.latest ? statusKey(model.latest.status, model.latest.outcome) : "new";
  const currentStep = model.latest
    ? latestStatus === "closed" || latestStatus === "lost"
      ? 2
      : latestStatus === "in_progress"
        ? 1
        : 0
    : -1;
  const latestCity = model.latest?.city || city;
  const latestMeta = [
    latestCity ? cityName(latestCity, locale) : copy.cityFallback,
    model.latest?.date ? dateLabel(model.latest.date, locale) : "",
  ]
    .filter(Boolean)
    .join(" · ");

  if (embedded) {
    return (
      <div className={`home-command-center is-embedded is-${model.mode}`}>
        <div className="app-hero-copy">
          <span className="app-concierge-eyebrow">{copy.eyebrow}</span>
          <p>
            <span id="concierge-title">{copy.title[model.mode]}</span>
          </p>
          <span>{copy.description[model.mode]}</span>
        </div>
        <div className="app-brief-signals">
          <span>
            <Heart aria-hidden="true" />
            {copy.saved}: {favoriteCount}
          </span>
          <span>
            <ClipboardList aria-hidden="true" />
            {copy.requests}: {leads.length}
          </span>
          {pendingReplies > 0 && (
            <span className="has-value">
              <MessageCircle aria-hidden="true" />
              {copy.replies}: {pendingReplies}
            </span>
          )}
        </div>
        {model.latest && (
          <div className="home-command-latest">
            <div className="home-command-latest-label">
              <span>{copy.latest}</span>
              <span className="home-command-status">{copy.status[latestStatus]}</span>
            </div>
            <strong>{model.latest.profile_name || latestMeta || copy.cityFallback}</strong>
            <span className="home-command-meta">
              <MapPin aria-hidden="true" />
              {latestMeta || copy.cityFallback}
            </span>
            <ol className="home-command-progress" aria-label={copy.latest}>
              {copy.steps.map((step, index) => (
                <li key={step} className={index <= currentStep ? "is-done" : ""}>
                  <span aria-hidden="true">{index <= currentStep ? <Check /> : index + 1}</span>
                  <small>{step}</small>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="app-brief-actions">
          <Link to={model.primaryTo} onClick={() => haptic.tap()} className="app-brief-primary">
            {copy.primary[model.mode]} <ArrowRight aria-hidden="true" />
          </Link>
          <Link to={model.secondaryTo} onClick={() => haptic.tap()} className="app-brief-secondary">
            {copy.secondary[model.mode]} <ChevronRight aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <section
      className={`home-command-center is-${model.mode}`}
      aria-labelledby="home-command-title"
    >
      <div className="home-command-heading">
        <div>
          <span className="app-eyebrow">{copy.eyebrow}</span>
          <h2 id="home-command-title">{copy.title[model.mode]}</h2>
        </div>
        <span className="home-command-private">
          <Sparkles aria-hidden="true" />
          {copy.private}
        </span>
      </div>
      <p className="home-command-description">{copy.description[model.mode]}</p>

      <div className="home-command-stats" aria-label={copy.eyebrow}>
        <span>
          <Heart aria-hidden="true" />
          <strong>{favoriteCount}</strong>
          <small>{copy.saved}</small>
        </span>
        <span>
          <ClipboardList aria-hidden="true" />
          <strong>{leads.length}</strong>
          <small>{copy.requests}</small>
        </span>
        <span className={pendingReplies > 0 ? "has-value" : ""}>
          <MessageCircle aria-hidden="true" />
          <strong>{pendingReplies > 0 ? pendingReplies : "—"}</strong>
          <small>{pendingReplies > 0 ? copy.replies : copy.noReplies}</small>
        </span>
      </div>

      {model.latest && (
        <div className="home-command-latest">
          <div className="home-command-latest-label">
            <span>{copy.latest}</span>
            <span className="home-command-status">{copy.status[latestStatus]}</span>
          </div>
          <strong>{model.latest.profile_name || latestMeta || copy.cityFallback}</strong>
          <span className="home-command-meta">
            <MapPin aria-hidden="true" />
            {latestMeta || copy.cityFallback}
          </span>
          <ol className="home-command-progress" aria-label={copy.latest}>
            {copy.steps.map((step, index) => (
              <li key={step} className={index <= currentStep ? "is-done" : ""}>
                <span aria-hidden="true">{index <= currentStep ? <Check /> : index + 1}</span>
                <small>{step}</small>
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="home-command-actions">
        <Link to={model.primaryTo} onClick={() => haptic.tap()} className="home-command-primary">
          {copy.primary[model.mode]} <ArrowRight aria-hidden="true" />
        </Link>
        <Link
          to={model.secondaryTo}
          onClick={() => haptic.tap()}
          className="home-command-secondary"
        >
          {copy.secondary[model.mode]} <ChevronRight aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
