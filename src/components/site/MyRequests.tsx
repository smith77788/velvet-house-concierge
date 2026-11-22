import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { CalendarClock, CalendarPlus, Star, X } from "lucide-react";
import { meCancelRequest, meReview, meRescheduleRequest } from "@/lib/me.server";
import { getInitData, haptic, isTelegram, openExternal, waitForInitData } from "@/lib/telegram";
import { addDays, formatDay, isDayKey, todayKey } from "@/lib/calendar";
import { buildIcs, googleCalendarUrl, type CalendarEvent } from "@/lib/ics";
import { LOCALE_REGISTRY, type LocaleCode } from "@/lib/site";
import { CITIES, cityName } from "@/lib/cities";
import { durationLabel } from "@/lib/durations";
import type { MyRequestDetails, MyRequestReview } from "@/server/my-requests";

// "My requests" in the member centre: where each request stands (received →
// in progress → completed, with the time of every step), what happens next,
// and, once it is completed, a rating left right here.

type Lead = {
  id: string;
  profile_id: string | null;
  profile_name: string | null;
  city: string;
  date: string | null;
  duration: string | null;
  status: string;
  /** How a closed request ended: "lost" = the meeting did not take place. */
  outcome?: string | null;
  created_at: string;
};

const STEPS = ["new", "in_progress", "closed"] as const;

const CALENDAR = {
  ru: { add: "В календарь", title: "Частная встреча", hint: "Без имён и названия сервиса" },
  en: { add: "Add to calendar", title: "Private meeting", hint: "No names, no service name" },
  ar: { add: "أضف إلى التقويم", title: "موعد خاص", hint: "بلا أسماء ولا اسم الخدمة" },
} as const;

/** Discreet calendar entry: .ics file in a browser, Google Calendar inside Telegram. */
function addToCalendar(event: CalendarEvent) {
  haptic.tap();
  if (isTelegram()) {
    const url = googleCalendarUrl(event);
    if (url) openExternal(url);
    return;
  }
  const ics = buildIcs(event);
  if (!ics) return;
  const href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = href;
  a.download = "meeting.ics";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

const TEXT = {
  ru: {
    steps: { new: "Принята", in_progress: "В работе", closed: "Завершена" },
    meeting: "Встреча",
    sent: "Отправлена",
    next: {
      new: "Менеджер уже видит заявку и напишет вам в выбранный канал.",
      in_progress:
        "Менеджер уточняет детали и условия. Если хотите что-то добавить, откройте закреплённый чат менеджера в разделе «Чаты».",
    },
    again: "Повторить",
    lost: "Не состоялась",
    lostNext: "Эта встреча не сложилась. Подберём другой вариант на те же даты.",
    alternatives: "Похожие анкеты",
    rate: "Оценить встречу",
    yourRating: "Ваша оценка",
    review: { pending: "на проверке", approved: "опубликована", rejected: "не опубликована" },
    textPh: "Пара слов о встрече (по желанию). Без имён и контактов.",
    send: "Отправить отзыв",
    sending: "Отправка…",
    cancel: "Не сейчас",
    thanks: "Спасибо! Отзыв появится на сайте после проверки, анонимно: без имени и контактов.",
    exists: "Отзыв на эту заявку уже есть.",
    lostNoRate: "Эта встреча не состоялась, оценивать нечего.",
    reopened: "Заявка снова в работе. Оценить встречу можно будет после неё.",
    error: "Не удалось отправить. Попробуйте ещё раз.",
    stars: "Оценка",
    change: {
      move: "Перенести дату",
      cancel: "Отменить заявку",
      newDate: "Новая дата",
      save: "Перенести",
      saving: "Сохраняем…",
      moved: "Дата перенесена, менеджер уже знает.",
      movedBusy:
        "Дата перенесена. В этот день модель отмечена занятой: менеджер предложит другое время или похожую анкету.",
      sameDate: "Это та же дата.",
      badDate: "Выберите дату не раньше сегодняшней и не позже чем через год.",
      confirm: "Отменить заявку? Менеджер сразу узнает, и модель не будет держать для вас дату.",
      reasonPh: "Причина (по желанию)",
      yes: "Да, отменить",
      no: "Не отменять",
      cancelled: "Заявка отменена. Спасибо, что предупредили.",
      closed: "Заявка уже закрыта менеджером.",
    },
  },
  en: {
    steps: { new: "Received", in_progress: "In progress", closed: "Completed" },
    meeting: "Meeting",
    sent: "Sent",
    next: {
      new: "A manager already sees your request and will write to you on the channel you chose.",
      in_progress:
        "A manager is confirming the details and terms. To add something, open the pinned manager chat in Chats.",
    },
    again: "Book again",
    lost: "Did not happen",
    lostNext: "This meeting did not work out. We can find another option for the same dates.",
    alternatives: "Similar profiles",
    rate: "Rate the meeting",
    yourRating: "Your rating",
    review: { pending: "under review", approved: "published", rejected: "not published" },
    textPh: "A few words about the meeting (optional). No names or contacts.",
    send: "Send review",
    sending: "Sending…",
    cancel: "Not now",
    thanks:
      "Thank you! Your review will appear on the site after moderation, anonymously: no name or contacts.",
    exists: "This request already has a review.",
    lostNoRate: "This meeting did not take place, so there is nothing to rate.",
    reopened: "The request is back in progress. You can rate the meeting once it has happened.",
    error: "Could not send. Please try again.",
    stars: "Rating",
    change: {
      move: "Change date",
      cancel: "Cancel request",
      newDate: "New date",
      save: "Move",
      saving: "Saving…",
      moved: "Date changed, the manager already knows.",
      movedBusy:
        "Date changed. The model is marked busy that day: the manager will suggest another time or a similar profile.",
      sameDate: "That is the same date.",
      badDate: "Choose a date from today up to one year ahead.",
      confirm:
        "Cancel this request? The manager is told at once and the date is no longer held for you.",
      reasonPh: "Reason (optional)",
      yes: "Yes, cancel",
      no: "Keep it",
      cancelled: "Request cancelled. Thank you for letting us know.",
      closed: "The manager has already closed this request.",
    },
  },
  ar: {
    steps: { new: "تم الاستلام", in_progress: "قيد التنفيذ", closed: "مكتمل" },
    meeting: "الموعد",
    sent: "أُرسل",
    next: {
      new: "يرى المدير طلبك الآن وسيكتب إليك عبر القناة التي اخترتها.",
      in_progress:
        "يتحقق المدير من التفاصيل والشروط. لإضافة شيء، افتح محادثة المدير المثبتة في قسم المحادثات.",
    },
    again: "احجز مجدداً",
    lost: "لم يتم",
    lostNext: "لم يتم هذا اللقاء. سنجد خياراً آخر للمواعيد نفسها.",
    alternatives: "ملفات مشابهة",
    rate: "قيّم اللقاء",
    yourRating: "تقييمك",
    review: { pending: "قيد المراجعة", approved: "منشور", rejected: "غير منشور" },
    textPh: "بضع كلمات عن اللقاء (اختياري). بدون أسماء أو جهات اتصال.",
    send: "إرسال التقييم",
    sending: "جارٍ الإرسال…",
    cancel: "ليس الآن",
    thanks: "شكراً! سيظهر تقييمك على الموقع بعد المراجعة، دون اسم أو بيانات تواصل.",
    exists: "يوجد تقييم لهذا الطلب بالفعل.",
    lostNoRate: "لم يتم هذا اللقاء، فلا يوجد ما يُقيَّم.",
    reopened: "عاد الطلب قيد التنفيذ. يمكنك تقييم اللقاء بعد حدوثه.",
    error: "تعذّر الإرسال. حاول مرة أخرى.",
    stars: "التقييم",
    change: {
      move: "تغيير الموعد",
      cancel: "إلغاء الطلب",
      newDate: "الموعد الجديد",
      save: "نقل",
      saving: "جارٍ الحفظ…",
      moved: "تم تغيير الموعد، والمدير على علم بذلك.",
      movedBusy:
        "تم تغيير الموعد. العارضة مشغولة في ذلك اليوم: سيقترح المدير وقتاً آخر أو ملفاً مشابهاً.",
      sameDate: "هذا هو الموعد نفسه.",
      badDate: "اختر موعداً من اليوم وحتى سنة من الآن.",
      confirm: "هل تريد إلغاء الطلب؟ سيعلم المدير فوراً ولن يُحجز الموعد لك.",
      reasonPh: "السبب (اختياري)",
      yes: "نعم، ألغِ",
      no: "إبقاء الطلب",
      cancelled: "تم إلغاء الطلب. شكراً لإبلاغنا.",
      closed: "أغلق المدير هذا الطلب بالفعل.",
    },
  },
} satisfies Record<LocaleCode, unknown>;

/** The catalogue city of a request ("Москва", "Dubai" or a slug), if it is one we list. */
function citySlugOf(city: string): string | undefined {
  const c = city.trim().toLowerCase();
  if (!c) return undefined;
  return CITIES.find((x) => [x.slug, x.ru, x.en, x.ar].some((v) => v.toLowerCase() === c))?.slug;
}

const stepTime = (iso: string, locale: LocaleCode) =>
  iso
    ? new Date(iso).toLocaleString(LOCALE_REGISTRY[locale].dateLocale, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

export function MyRequests({
  leads,
  details,
  locale,
}: {
  leads: Lead[];
  details: Record<string, MyRequestDetails> | undefined;
  locale: LocaleCode;
}) {
  return (
    <ul className="divide-y divide-line">
      {leads.map((l) => (
        <RequestItem key={l.id} lead={l} detail={details?.[l.id]} locale={locale} />
      ))}
    </ul>
  );
}

function RequestItem({
  lead: l,
  detail,
  locale,
}: {
  lead: Lead;
  detail: MyRequestDetails | undefined;
  locale: LocaleCode;
}) {
  const T = TEXT[locale];
  // Left here just now, else as loaded (a reload after "already rated" brings it).
  const [justLeft, setReview] = useState<MyRequestReview | null>(null);
  const review = justLeft ?? detail?.review ?? null;
  const status = (STEPS as readonly string[]).includes(l.status)
    ? (l.status as (typeof STEPS)[number])
    : "new";
  const current = STEPS.indexOf(status);
  // Closed as "did not work out": no rating, the last step reads as such.
  const lost = status === "closed" && l.outcome === "lost";
  const reached = new Map((detail?.steps ?? []).map((s) => [s.status, s.at]));
  const meeting = l.date ? (isDayKey(l.date) ? formatDay(l.date, locale, true) : l.date) : "";
  // Requests store the Russian city and duration; read them in the guest's language.
  const slug = citySlugOf(l.city);
  const city = slug ? cityName(slug, locale) : l.city;
  const title = l.profile_name || city;

  return (
    <li className="py-4">
      <div className="flex items-baseline justify-between gap-4">
        <div className="min-w-0 text-ink truncate">
          {l.profile_id && l.profile_name ? (
            <Link to="/profiles/$id" params={{ id: l.profile_id }} className="hover:underline">
              {title}
            </Link>
          ) : (
            title
          )}
        </div>
        <span
          className={`shrink-0 text-[12px] uppercase tracking-[0.12em] ${status === "closed" ? "text-ink-muted" : "text-brand"}`}
        >
          {lost ? T.lost : T.steps[status]}
        </span>
      </div>
      <div className="mt-1 text-[13px] text-ink-muted">
        {[
          meeting ? `${T.meeting}: ${meeting}` : "",
          l.duration ? durationLabel(l.duration, locale) : "",
          l.profile_name && city ? city : "",
        ]
          .filter(Boolean)
          .join(" · ") || `${T.sent} ${stepTime(l.created_at, locale)}`}
      </div>

      {/* Progress: every step with the time it was reached. */}
      <ol className="mt-4 grid grid-cols-3 gap-2" aria-label={lost ? T.lost : T.steps[status]}>
        {STEPS.map((step, i) => {
          const done = i <= current;
          const at = reached.get(step) ?? (i === 0 ? l.created_at : "");
          return (
            <li key={step} className="min-w-0" aria-current={i === current ? "step" : undefined}>
              <span
                className={`block h-[3px] rounded-full ${done ? (lost && step === "closed" ? "bg-ink-muted" : "bg-brand") : "bg-line"}`}
                aria-hidden="true"
              />
              <span
                className={`mt-2 block text-[12px] leading-tight ${done ? "text-ink" : "text-ink-muted"}`}
              >
                {lost && step === "closed" ? T.lost : T.steps[step]}
              </span>
              {done && at && (
                <span className="block text-[11px] text-ink-muted tabular-nums">
                  {stepTime(at, locale)}
                </span>
              )}
            </li>
          );
        })}
      </ol>

      {status !== "closed" && (
        <p className="mt-3 text-[13px] leading-relaxed text-ink-2">{T.next[status]}</p>
      )}
      {status !== "closed" && <RequestChanges lead={l} locale={locale} />}
      {status !== "closed" && l.date && isDayKey(l.date) && l.date >= todayKey() && (
        <button
          type="button"
          onClick={() =>
            addToCalendar({
              uid: `request-${l.id}@concierge`,
              day: l.date!,
              title: CALENDAR[locale].title,
              location: l.city || undefined,
            })
          }
          title={CALENDAR[locale].hint}
          className="mt-3 inline-flex items-center gap-1.5 min-h-11 text-[13px] text-ink link-line"
        >
          <CalendarPlus className="w-4 h-4 text-brand" strokeWidth={1.5} aria-hidden="true" />
          {CALENDAR[locale].add}
          <span className="text-ink-muted"> · {CALENDAR[locale].hint}</span>
        </button>
      )}

      {lost && (
        <div className="mt-3 space-y-2">
          <p className="text-[13px] leading-relaxed text-ink-2">{T.lostNext}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link
              to="/profiles"
              search={slug ? { city: slug } : {}}
              onClick={() => haptic.tap()}
              className="link-line text-[13px] text-ink"
            >
              {T.alternatives}
            </Link>
            <Link
              to="/contact"
              onClick={() => haptic.tap()}
              className="link-line text-[13px] text-ink"
            >
              {T.again}
            </Link>
          </div>
        </div>
      )}
      {status === "closed" && !lost && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          {review ? (
            <span className="text-[13px] text-ink-2">
              {T.yourRating}:{" "}
              <span className="text-brand tracking-[0.1em]" aria-hidden="true">
                {"★".repeat(review.rating)}
                <span className="text-ink/20">{"★".repeat(5 - review.rating)}</span>
              </span>
              <span className="sr-only">{review.rating} / 5</span>
              <span className="text-ink-muted"> · {T.review[review.status]}</span>
            </span>
          ) : (
            <ReviewForm leadId={l.id} locale={locale} onDone={setReview} />
          )}
          <Link
            to={l.profile_id ? "/book/$profileId" : "/contact"}
            params={l.profile_id ? { profileId: l.profile_id } : undefined}
            onClick={() => haptic.tap()}
            className="link-line text-[13px] text-ink"
          >
            {T.again}
          </Link>
        </div>
      )}
    </li>
  );
}

function ReviewForm({
  leadId,
  locale,
  onDone,
}: {
  leadId: string;
  locale: LocaleCode;
  onDone: (r: MyRequestReview) => void;
}) {
  const T = TEXT[locale];
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const send = useMutation({
    mutationFn: async () =>
      meReview({
        data: {
          initData: getInitData() || (await waitForInitData(5000)),
          leadId,
          rating,
          text: text.trim(),
        },
      }),
    onSuccess: (r) => {
      if (r.ok) {
        haptic.success();
        toast.success(T.thanks);
        onDone(r.review);
      } else if (r.reason === "exists" || r.reason === "lost" || r.reason === "not_closed") {
        // The request changed since the page loaded (rated in the bot, marked
        // as not taking place, or reopened by a manager): say which, and
        // reload the list so it shows the request as it is now.
        toast.message(
          r.reason === "exists" ? T.exists : r.reason === "lost" ? T.lostNoRate : T.reopened,
        );
        setOpen(false);
        void qc.invalidateQueries({ queryKey: ["me"] });
      } else {
        haptic.error();
        toast.error(T.error);
      }
    },
    onError: () => {
      haptic.error();
      toast.error(T.error);
    },
  });

  if (!open)
    return (
      <button
        type="button"
        onClick={() => {
          haptic.tap();
          setOpen(true);
        }}
        className="chip [--chip-h:2.25rem] inline-flex items-center gap-1.5"
      >
        <Star className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
        {T.rate}
      </button>
    );

  return (
    <form
      className="w-full mt-1 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (rating && !send.isPending) send.mutate();
      }}
    >
      <div role="radiogroup" aria-label={T.stars} className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={`${n} / 5`}
            onClick={() => {
              haptic.select();
              setRating(n);
            }}
            className="h-11 w-11 grid place-items-center"
          >
            <Star
              className={`w-6 h-6 ${n <= rating ? "fill-brand text-brand" : "text-ink-muted"}`}
              strokeWidth={1.25}
              aria-hidden="true"
            />
          </button>
        ))}
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={2}
        maxLength={800}
        placeholder={T.textPh}
        aria-label={T.textPh}
        className="field resize-none leading-relaxed"
      />
      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={!rating || send.isPending}
          className="btn-secondary btn-compact"
        >
          {send.isPending ? T.sending : T.send}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-[13px] text-ink-muted hover:text-ink"
        >
          {T.cancel}
        </button>
      </div>
    </form>
  );
}

/**
 * Plans change: the guest moves the date or cancels an open request right
 * here, and the managers are told at once (instead of a silent no-show or a
 * duplicate request for the new date).
 */
function RequestChanges({ lead, locale }: { lead: Lead; locale: LocaleCode }) {
  const T = TEXT[locale].change;
  const qc = useQueryClient();
  const [mode, setMode] = useState<"idle" | "move" | "cancel">("idle");
  const today = todayKey();
  const [day, setDay] = useState(
    lead.date && isDayKey(lead.date) && lead.date >= today ? lead.date : today,
  );
  const [reason, setReason] = useState("");
  const done = (ok: string) => {
    haptic.success();
    toast.success(ok);
    setMode("idle");
    void qc.invalidateQueries({ queryKey: ["me"] });
  };
  const failed = (reason?: string) => {
    haptic.error();
    if (reason === "closed") {
      toast.message(T.closed);
      setMode("idle");
      void qc.invalidateQueries({ queryKey: ["me"] });
    } else if (reason === "same_date") toast.message(T.sameDate);
    else if (reason === "bad_date") toast.error(T.badDate);
    else toast.error(TEXT[locale].error);
  };
  const initData = async () => getInitData() || (await waitForInitData(5000));
  const move = useMutation({
    mutationFn: async () =>
      meRescheduleRequest({ data: { initData: await initData(), leadId: lead.id, date: day } }),
    onSuccess: (r) => (r.ok ? done(r.busy ? T.movedBusy : T.moved) : failed(r.reason)),
    onError: () => failed(),
  });
  const cancel = useMutation({
    mutationFn: async () =>
      meCancelRequest({
        data: { initData: await initData(), leadId: lead.id, reason: reason.trim() },
      }),
    onSuccess: (r) => (r.ok ? done(T.cancelled) : failed(r.reason)),
    onError: () => failed(),
  });

  if (mode === "move")
    return (
      <form
        className="mt-3 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!move.isPending) move.mutate();
        }}
      >
        <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
          {T.newDate}
          <input
            type="date"
            value={day}
            min={today}
            max={addDays(today, 365)}
            onChange={(e) => setDay(e.target.value)}
            className="field w-auto"
            required
          />
        </label>
        <button
          type="submit"
          disabled={move.isPending || !day}
          className="btn-secondary btn-compact"
        >
          {move.isPending ? T.saving : T.save}
        </button>
        <button
          type="button"
          onClick={() => setMode("idle")}
          className="min-h-11 text-[13px] text-ink-muted hover:text-ink"
        >
          {TEXT[locale].cancel}
        </button>
      </form>
    );

  if (mode === "cancel")
    return (
      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!cancel.isPending) cancel.mutate();
        }}
      >
        <p className="text-[13px] leading-relaxed text-ink-2">{T.confirm}</p>
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={300}
          placeholder={T.reasonPh}
          aria-label={T.reasonPh}
          className="field"
        />
        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={cancel.isPending} className="btn-secondary btn-compact">
            {cancel.isPending ? T.saving : T.yes}
          </button>
          <button
            type="button"
            onClick={() => setMode("idle")}
            className="min-h-11 text-[13px] text-ink-muted hover:text-ink"
          >
            {T.no}
          </button>
        </div>
      </form>
    );

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <button
        type="button"
        onClick={() => {
          haptic.tap();
          setMode("move");
        }}
        className="inline-flex items-center gap-1.5 min-h-11 text-[13px] text-ink link-line"
      >
        <CalendarClock className="w-4 h-4 text-brand" strokeWidth={1.5} aria-hidden="true" />
        {T.move}
      </button>
      <button
        type="button"
        onClick={() => {
          haptic.tap();
          setMode("cancel");
        }}
        className="inline-flex items-center gap-1.5 min-h-11 text-[13px] text-ink-muted hover:text-ink"
      >
        <X className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
        {T.cancel}
      </button>
    </div>
  );
}
