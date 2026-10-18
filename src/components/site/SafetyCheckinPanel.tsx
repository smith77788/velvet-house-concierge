import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, LifeBuoy, ShieldCheck, Timer } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  safetyCheckinConfirmSafe,
  safetyCheckinGet,
  safetyCheckinRequestHelp,
  safetyCheckinStart,
} from "@/lib/safety-checkin.server";
import { getInitData, haptic, waitForInitData } from "@/lib/telegram";

type Locale = "ru" | "en" | "ar";

const COPY = {
  ru: {
    title: "Безопасная связь",
    intro:
      "Добровольная сессия на 30 минут. Это сигнал консьержу, а не экстренная служба и не обещание мгновенной помощи.",
    start: "Начать сессию",
    active: "Сессия активна",
    activeHint:
      "Если всё в порядке, подтвердите это. Если нужна связь с консьержем — отправьте сигнал помощи.",
    safe: "Я в порядке",
    help: "Нужна связь с консьержем",
    safeDone: "Состояние подтверждено",
    helpDone: "Сигнал передан консьержу",
    expired: "Сессия завершена по времени",
    terminalHint:
      "Новая сессия создаётся отдельной кнопкой. Геолокация и содержание сообщений не сохраняются.",
    signIn: "Откройте этот раздел внутри Telegram, чтобы включить сессию.",
    unavailable: "Сервис временно недоступен. Попробуйте ещё раз позже.",
    working: "Сохраняем…",
  },
  en: {
    title: "Safety connection",
    intro:
      "A voluntary 30-minute session. This is a concierge signal, not an emergency service or a promise of instant help.",
    start: "Start session",
    active: "Session is active",
    activeHint:
      "Confirm that you are okay, or send a signal when you need the concierge to contact you.",
    safe: "I am okay",
    help: "Ask the concierge to contact me",
    safeDone: "Status confirmed",
    helpDone: "Signal sent to the concierge",
    expired: "Session expired",
    terminalHint:
      "A new session can be started separately. Location and message content are not stored.",
    signIn: "Open this section inside Telegram to start a session.",
    unavailable: "The service is temporarily unavailable. Please try again later.",
    working: "Saving…",
  },
  ar: {
    title: "اتصال آمن",
    intro:
      "جلسة اختيارية لمدة 30 دقيقة. هذه إشارة للكونسيرج وليست خدمة طوارئ أو وعدًا بمساعدة فورية.",
    start: "بدء الجلسة",
    active: "الجلسة نشطة",
    activeHint: "أكد أنك بخير، أو أرسل إشارة عندما تحتاج إلى تواصل الكونسيرج.",
    safe: "أنا بخير",
    help: "اطلب تواصل الكونسيرج",
    safeDone: "تم تأكيد الحالة",
    helpDone: "تم إرسال الإشارة إلى الكونسيرج",
    expired: "انتهت الجلسة",
    terminalHint: "يمكن بدء جلسة جديدة بشكل منفصل. لا يتم حفظ الموقع أو محتوى الرسائل.",
    signIn: "افتح هذا القسم داخل تيليجرام لبدء جلسة.",
    unavailable: "الخدمة غير متاحة مؤقتًا. يرجى المحاولة لاحقًا.",
    working: "جارٍ الحفظ…",
  },
} as const;

function idempotencyKey(prefix: string): string {
  const suffix =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${suffix}`;
}

export function SafetyCheckinPanel({ locale }: { locale: string }) {
  const T = COPY[(locale as Locale) in COPY ? (locale as Locale) : "en"];
  const queryClient = useQueryClient();
  const [initData, setInitData] = useState("");
  useEffect(() => {
    let cancelled = false;
    void waitForInitData().then((value) => {
      if (!cancelled) setInitData(value || getInitData());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const sessionQuery = useQuery({
    queryKey: ["safety-checkin", initData],
    queryFn: () => safetyCheckinGet({ data: { initData } }),
    enabled: Boolean(initData),
    staleTime: 15_000,
  });
  const session = sessionQuery.data?.ok ? sessionQuery.data.session : null;
  const mutation = useMutation({
    mutationFn: async (action: "start" | "safe" | "help") => {
      if (action === "start")
        return safetyCheckinStart({
          data: { initData, idempotencyKey: idempotencyKey("safety-start") },
        });
      if (!session) throw new Error("SAFETY_SESSION_REQUIRED");
      const data = {
        initData,
        sessionId: session.id,
        idempotencyKey: idempotencyKey(`safety-${action}`),
      };
      return action === "safe"
        ? safetyCheckinConfirmSafe({ data })
        : safetyCheckinRequestHelp({ data });
    },
    onSuccess: () => {
      haptic.success();
      void queryClient.invalidateQueries({ queryKey: ["safety-checkin", initData] });
    },
  });
  const status = session?.status;
  const message = useMemo(() => {
    if (mutation.isError || (sessionQuery.data && !sessionQuery.data.ok)) return T.unavailable;
    if (status === "safe") return T.safeDone;
    if (status === "help_requested") return T.helpDone;
    if (status === "expired") return T.expired;
    return null;
  }, [T, mutation.isError, sessionQuery.data, status]);

  return (
    <section
      className="app-card mt-6 border-brand/20 bg-brand-tint/10 p-4"
      aria-labelledby="safety-checkin-title"
    >
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
        <div className="min-w-0">
          <p className="meta text-brand-2">{T.title}</p>
          <h3 id="safety-checkin-title" className="mt-1 text-sm font-medium text-ink">
            {T.intro}
          </h3>
        </div>
      </div>

      {!initData ? (
        <p className="mt-4 text-sm text-ink-muted">{T.signIn}</p>
      ) : status === "active" && session ? (
        <div className="mt-4 space-y-3">
          <div className="flex items-center gap-2 text-sm text-ink-2">
            <Timer className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>{T.active}</span>
          </div>
          <p className="text-xs leading-relaxed text-ink-muted">{T.activeHint}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              className="btn-primary min-h-11"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate("safe")}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {mutation.isPending ? T.working : T.safe}
            </button>
            <button
              type="button"
              className="btn-secondary min-h-11"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate("help")}
            >
              <LifeBuoy className="h-4 w-4" aria-hidden="true" />
              {T.help}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4">
          {message && <p className="text-sm text-ink-2">{message}</p>}
          <p className="mt-2 text-xs leading-relaxed text-ink-muted">{T.terminalHint}</p>
          <button
            type="button"
            className="btn-secondary mt-3 min-h-11"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate("start")}
          >
            {mutation.isPending ? T.working : T.start}
          </button>
        </div>
      )}
    </section>
  );
}
