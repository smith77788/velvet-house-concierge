import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  LoaderCircle,
  RefreshCw,
  Shield,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  requestRoomCommitment,
  requestRoomCreate,
  requestRoomGet,
  requestRoomTransition,
  type RequestRoomResult,
} from "@/lib/request-room.server";
import type { RequestRoomState, RequestRoomView } from "@/server/request-room";
import { confirmAction, haptic } from "@/lib/telegram";
import { useChatAuth } from "@/lib/use-chat-auth";
import { useI18n } from "@/lib/i18n";

const COPY = {
  ru: {
    eyebrow: "Личная комната запроса",
    title: "Всё важное — в одном защищённом потоке",
    intro:
      "Запрос, подтверждённые условия и следующие шаги сохраняются с версиями. Цена и наличие не угадываются автоматически.",
    profile: "Анкета",
    profileName: "Имя анкеты",
    city: "Город",
    date: "Желаемая дата",
    duration: "Продолжительность",
    language: "Язык",
    notes: "Пожелания",
    create: "Создать приватную комнату",
    signin: "Откройте комнату из Telegram Mini App, чтобы привязать запрос к вашему аккаунту.",
    received: "Запрос принят",
    clarification: "Нужно уточнение",
    matching: "Подбираем варианты",
    availability: "Проверяем наличие",
    quote: "Условия готовы",
    payment: "Ожидаем оплату",
    confirmed: "Подтверждено",
    completed: "Завершено",
    cancelled: "Отменено",
    cancel: "Отменить запрос",
    cancelConfirm: "Отменить приватный запрос?",
    emptyCommitments: "Подтверждённых условий пока нет. Менеджер добавит их в эту комнату.",
    ledger: "Журнал обязательств",
    current: "Текущая версия",
    superseded: "Предыдущая версия",
    polling: "Обновляем статус…",
    retry: "Повторить",
    error: "Комната временно недоступна.",
    disabled: "Private Request Room пока включается поэтапно.",
    manager: "Режим менеджера",
    transition: "Перевести в",
    addCommitment: "Зафиксировать условия",
    availabilityState: "Наличие",
    unconfirmed: "Не подтверждено",
    available: "Подтверждено",
    unavailable: "Недоступно",
    amount: "Сумма в минимальных единицах",
    currency: "Валюта",
    paymentReference: "Reference оплаты",
    paymentVerified: "Оплата проверена менеджером",
    validUntil: "Условия действуют до",
    managerNotes: "Комментарий менеджера",
    saved: "Сохранено",
    noAmount: "Сумма не указана",
    noPayment: "Оплата не подтверждена",
    unavailableAvailability: "Наличие не подтверждено",
  },
  en: {
    eyebrow: "Private request room",
    title: "One protected place for every next step",
    intro:
      "Your request, confirmed terms and next actions are versioned. We never guess a price or availability.",
    profile: "Profile",
    profileName: "Profile name",
    city: "City",
    date: "Requested date",
    duration: "Duration",
    language: "Language",
    notes: "Notes",
    create: "Create private room",
    signin: "Open the room from the Telegram Mini App to bind the request to your account.",
    received: "Request received",
    clarification: "Clarification needed",
    matching: "Matching options",
    availability: "Checking availability",
    quote: "Terms ready",
    payment: "Awaiting payment",
    confirmed: "Confirmed",
    completed: "Completed",
    cancelled: "Cancelled",
    cancel: "Cancel request",
    cancelConfirm: "Cancel this private request?",
    emptyCommitments: "No confirmed terms yet. A manager will add them here.",
    ledger: "Commitment ledger",
    current: "Current version",
    superseded: "Previous version",
    polling: "Refreshing status…",
    retry: "Retry",
    error: "The room is temporarily unavailable.",
    disabled: "Private Request Room is rolling out gradually.",
    manager: "Manager mode",
    transition: "Move to",
    addCommitment: "Record terms",
    availabilityState: "Availability",
    unconfirmed: "Unconfirmed",
    available: "Confirmed",
    unavailable: "Unavailable",
    amount: "Amount in minor units",
    currency: "Currency",
    paymentReference: "Payment reference",
    paymentVerified: "Payment verified by manager",
    validUntil: "Terms valid until",
    managerNotes: "Manager note",
    saved: "Saved",
    noAmount: "No amount provided",
    noPayment: "Payment not confirmed",
    unavailableAvailability: "Availability not confirmed",
  },
  ar: {
    eyebrow: "غرفة الطلب الخاصة",
    title: "كل خطوة مهمة في مكان آمن",
    intro: "يتم حفظ الطلب والشروط المؤكدة والإجراءات التالية بإصدارات. لا نخمن السعر أو التوفر.",
    profile: "الملف",
    profileName: "اسم الملف",
    city: "المدينة",
    date: "التاريخ المطلوب",
    duration: "المدة",
    language: "اللغة",
    notes: "ملاحظات",
    create: "إنشاء غرفة خاصة",
    signin: "افتح الغرفة من تطبيق Telegram لربط الطلب بحسابك.",
    received: "تم استلام الطلب",
    clarification: "نحتاج توضيحاً",
    matching: "نبحث عن الخيارات",
    availability: "نتحقق من التوفر",
    quote: "الشروط جاهزة",
    payment: "بانتظار الدفع",
    confirmed: "تم التأكيد",
    completed: "اكتمل",
    cancelled: "ملغى",
    cancel: "إلغاء الطلب",
    cancelConfirm: "إلغاء هذا الطلب الخاص؟",
    emptyCommitments: "لا توجد شروط مؤكدة بعد. سيضيفها المدير هنا.",
    ledger: "سجل الالتزامات",
    current: "الإصدار الحالي",
    superseded: "الإصدار السابق",
    polling: "يتم تحديث الحالة…",
    retry: "إعادة المحاولة",
    error: "الغرفة غير متاحة مؤقتاً.",
    disabled: "يتم تشغيل الغرفة الخاصة تدريجياً.",
    manager: "وضع المدير",
    transition: "الانتقال إلى",
    addCommitment: "تسجيل الشروط",
    availabilityState: "التوفر",
    unconfirmed: "غير مؤكد",
    available: "مؤكد",
    unavailable: "غير متاح",
    amount: "المبلغ بالوحدات الصغرى",
    currency: "العملة",
    paymentReference: "مرجع الدفع",
    paymentVerified: "تم التحقق من الدفع",
    validUntil: "الشروط سارية حتى",
    managerNotes: "ملاحظة المدير",
    saved: "تم الحفظ",
    noAmount: "لم يتم تحديد المبلغ",
    noPayment: "لم يتم تأكيد الدفع",
    unavailableAvailability: "لم يتم تأكيد التوفر",
  },
} as const;

type Copy = (typeof COPY)[keyof typeof COPY];

type ManagerForm = {
  city: string;
  date: string;
  duration: string;
  availability: "unconfirmed" | "confirmed" | "unavailable";
  amount: string;
  currency: string;
  paymentReference: string;
  paymentVerified: boolean;
  validUntil: string;
  notes: string;
};

function makeIdempotencyKey(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`;
  return `${prefix}-${random}`;
}

function errorText(result: RequestRoomResult, T: Copy): string {
  if (result.ok) return "";
  if (result.reason === "disabled") return T.disabled;
  if (result.reason === "unauthorized") return T.signin;
  return T.error;
}

function stateLabel(state: RequestRoomState, T: Copy): string {
  return T[state];
}

function RequestShell({ children }: { children: ReactNode }) {
  return <section className="container-narrow pt-8 md:pt-16 pb-20">{children}</section>;
}

export function RequestRoomEntry() {
  const { locale } = useI18n();
  const T = COPY[locale];
  const { initData, ready } = useChatAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({
    profileName: "",
    city: "",
    date: "",
    duration: "",
    language: "",
    notes: "",
  });
  const create = useMutation({
    mutationFn: () =>
      requestRoomCreate({
        data: {
          initData,
          idempotencyKey: makeIdempotencyKey("room"),
          snapshot: {
            profileId: null,
            profileName: form.profileName,
            city: form.city,
            date: form.date || null,
            duration: form.duration || null,
            language: form.language || null,
            notes: form.notes || null,
            locale,
          },
        },
      }),
    onSuccess: (result) => {
      if (result.ok) {
        haptic.success();
        void nav({ to: "/request-room/$requestId", params: { requestId: result.room.id } });
      } else haptic.error();
    },
  });

  return (
    <RequestShell>
      <p className="meta text-ink-muted">{T.eyebrow}</p>
      <h1 className="mt-5 display-lg text-ink">{T.title}</h1>
      <p className="mt-5 lede max-w-xl">{T.intro}</p>
      {!ready ? (
        <Loading />
      ) : (
        <form
          className="mt-10 space-y-5 border border-line bg-paper-2/40 p-5 md:p-7"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <Field
            label={T.profileName}
            value={form.profileName}
            required
            onChange={(v) => setForm({ ...form, profileName: v })}
          />
          <Field
            label={T.city}
            value={form.city}
            required
            onChange={(v) => setForm({ ...form, city: v })}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={T.date}
              type="date"
              value={form.date}
              onChange={(v) => setForm({ ...form, date: v })}
            />
            <Field
              label={T.duration}
              value={form.duration}
              onChange={(v) => setForm({ ...form, duration: v })}
            />
          </div>
          <Field
            label={T.language}
            value={form.language}
            onChange={(v) => setForm({ ...form, language: v })}
          />
          <label className="block text-sm text-ink-2">
            <span className="mb-2 block">{T.notes}</span>
            <textarea
              className="input min-h-28 w-full resize-y"
              maxLength={2000}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </label>
          {create.data && !create.data.ok && <ErrorBox text={errorText(create.data, T)} />}
          {create.error && <ErrorBox text={T.error} />}
          <button className="btn-primary w-full" disabled={create.isPending} type="submit">
            {create.isPending ? (
              <LoaderCircle className="mx-auto h-4 w-4 animate-spin" />
            ) : (
              T.create
            )}
          </button>
        </form>
      )}
    </RequestShell>
  );
}

export function RequestRoom({ requestId }: { requestId: string }) {
  const { locale } = useI18n();
  const T = COPY[locale];
  const { initData, ready } = useChatAuth();
  const qc = useQueryClient();
  const key = ["request-room", requestId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => requestRoomGet({ data: { initData, requestId } }),
    enabled: ready,
    retry: false,
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
  const room = query.data?.ok ? query.data.room : null;
  const manager = query.data?.ok && query.data.viewer === "manager";
  const cancel = useMutation({
    mutationFn: () =>
      requestRoomTransition({
        data: {
          initData,
          requestId,
          to: "cancelled",
          expectedVersion: room?.version ?? 0,
          idempotencyKey: makeIdempotencyKey("cancel"),
        },
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  });
  const move = useMutation({
    mutationFn: (to: RequestRoomState) =>
      requestRoomTransition({
        data: {
          initData,
          requestId,
          to,
          expectedVersion: room?.version ?? 0,
          idempotencyKey: makeIdempotencyKey(`transition-${to}`),
        },
      }),
    onSuccess: (result) => {
      if (result.ok) haptic.success();
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const [commitmentForm, setCommitmentForm] = useState<ManagerForm>({
    city: "",
    date: "",
    duration: "",
    availability: "unconfirmed" as "unconfirmed" | "confirmed" | "unavailable",
    amount: "",
    currency: "",
    paymentReference: "",
    paymentVerified: false,
    validUntil: "",
    notes: "",
  });
  const commit = useMutation({
    mutationFn: () =>
      requestRoomCommitment({
        data: {
          initData,
          requestId,
          expectedVersion: room?.version ?? 0,
          idempotencyKey: makeIdempotencyKey("commitment"),
          city: commitmentForm.city || null,
          date: commitmentForm.date || null,
          duration: commitmentForm.duration || null,
          availability: commitmentForm.availability,
          amountMinor: commitmentForm.amount ? Number(commitmentForm.amount) : null,
          currency: commitmentForm.currency || null,
          paymentReference: commitmentForm.paymentReference || null,
          paymentVerifiedAt: commitmentForm.paymentVerified ? new Date().toISOString() : null,
          validUntil: commitmentForm.validUntil
            ? new Date(commitmentForm.validUntil).toISOString()
            : null,
          notes: commitmentForm.notes || null,
        },
      }),
    onSuccess: (result) => {
      if (result.ok) {
        haptic.success();
        void qc.invalidateQueries({ queryKey: key });
      }
    },
  });

  if (!ready || query.isPending)
    return (
      <RequestShell>
        <Loading />
      </RequestShell>
    );
  if (query.isError)
    return (
      <RequestShell>
        <ErrorState text={T.error} onRetry={() => void query.refetch()} T={T} />
      </RequestShell>
    );
  if (!query.data?.ok)
    return (
      <RequestShell>
        <ErrorState
          text={errorText(query.data ?? { ok: false, reason: "unavailable" }, T)}
          onRetry={() => void query.refetch()}
          T={T}
        />
      </RequestShell>
    );
  if (!room)
    return (
      <RequestShell>
        <ErrorState text={T.error} onRetry={() => void query.refetch()} T={T} />
      </RequestShell>
    );

  const targets = transitionTargets(room.state);
  const active = room.commitments.find((item) => item.status === "active") ?? null;
  return (
    <RequestShell>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="meta text-ink-muted">{T.eyebrow}</p>
          <h1 className="mt-3 display-md text-ink">{room.snapshot.profileName}</h1>
          <p className="mt-2 text-sm text-ink-muted">
            {room.snapshot.city}
            {room.snapshot.date ? ` · ${room.snapshot.date}` : ""}
          </p>
        </div>
        {query.isFetching && (
          <span className="inline-flex items-center gap-2 text-xs text-ink-muted" role="status">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            {T.polling}
          </span>
        )}
      </div>
      <div className="mt-8 flex flex-wrap items-center gap-2" aria-label={T.eyebrow}>
        <span className="rounded-full bg-ink px-3 py-1.5 text-xs text-paper">
          {stateLabel(room.state, T)}
        </span>
        <span className="text-xs text-ink-muted">v{room.version}</span>
      </div>
      <div className="mt-8 border border-line bg-paper-2/40 p-5 md:p-7">
        <div className="flex items-start gap-3">
          <Shield className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
          <p className="text-sm leading-relaxed text-ink-2">{T.intro}</p>
        </div>
        {active ? (
          <CommitmentCard commitment={active} T={T} current />
        ) : (
          <p className="mt-7 text-sm leading-relaxed text-ink-muted">{T.emptyCommitments}</p>
        )}
      </div>
      <section className="mt-8">
        <h2 className="serif text-2xl text-ink">{T.ledger}</h2>
        {room.commitments.length === 0 ? (
          <p className="mt-4 text-sm text-ink-muted">{T.emptyCommitments}</p>
        ) : (
          <div className="mt-4 space-y-3">
            {room.commitments.map((item) => (
              <CommitmentCard
                key={item.version}
                commitment={item}
                T={T}
                current={item.status === "active"}
              />
            ))}
          </div>
        )}
      </section>
      <div className="mt-8 flex flex-wrap gap-3">
        {room.state !== "completed" && room.state !== "cancelled" && (
          <button
            className="btn-secondary"
            disabled={cancel.isPending}
            onClick={() => void confirmAction(T.cancelConfirm).then((ok) => ok && cancel.mutate())}
            type="button"
          >
            <X className="h-4 w-4" />
            {T.cancel}
          </button>
        )}
        {manager &&
          targets.map((target) => (
            <button
              className="btn-primary"
              disabled={move.isPending}
              key={target}
              onClick={() => move.mutate(target)}
              type="button"
            >
              {T.transition} {stateLabel(target, T)}
              <ChevronRight className="h-4 w-4" />
            </button>
          ))}
      </div>
      {manager && (
        <ManagerPanel
          T={T}
          form={commitmentForm}
          setForm={setCommitmentForm}
          onSubmit={() => commit.mutate()}
          pending={commit.isPending}
        />
      )}
      {(cancel.data && !cancel.data.ok) ||
      (move.data && !move.data.ok) ||
      (commit.data && !commit.data.ok) ? (
        <ErrorBox text={T.error} />
      ) : null}
    </RequestShell>
  );
}

function transitionTargets(state: RequestRoomState): RequestRoomState[] {
  const map: Record<RequestRoomState, RequestRoomState[]> = {
    received: ["clarification", "matching"],
    clarification: ["matching"],
    matching: ["clarification", "availability"],
    availability: ["matching", "quote"],
    quote: ["availability", "payment"],
    payment: ["quote", "confirmed"],
    confirmed: ["completed"],
    completed: [],
    cancelled: [],
  };
  return map[state];
}

function CommitmentCard({
  commitment,
  T,
  current,
}: {
  commitment: RequestRoomView["commitments"][number];
  T: Copy;
  current: boolean;
}) {
  return (
    <article
      className={`border p-4 ${current ? "border-gold-line bg-paper-2/50" : "border-line opacity-70"}`}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-ink">
          {current ? T.current : T.superseded} · v{commitment.version}
        </span>
        <span className="text-xs text-ink-muted">
          {new Date(commitment.createdAt).toLocaleString()}
        </span>
      </div>
      <dl className="mt-4 grid gap-2 text-sm text-ink-2 sm:grid-cols-2">
        <Row label={T.city} value={commitment.city ?? "—"} />
        <Row label={T.date} value={commitment.date ?? "—"} />
        <Row label={T.duration} value={commitment.duration ?? "—"} />
        <Row
          label={T.availabilityState}
          value={
            commitment.availability === "confirmed"
              ? T.available
              : commitment.availability === "unavailable"
                ? T.unavailable
                : T.unconfirmed
          }
        />
        <Row
          label={T.amount}
          value={
            commitment.amountMinor === null
              ? T.noAmount
              : `${commitment.amountMinor} ${commitment.currency ?? ""}`
          }
        />
        <Row
          label={T.validUntil}
          value={commitment.validUntil ? new Date(commitment.validUntil).toLocaleString() : "—"}
        />
        <Row label={T.paymentReference} value={commitment.paymentReference ?? T.noPayment} />
      </dl>
      {commitment.notes && (
        <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
          {commitment.notes}
        </p>
      )}
      {Object.keys(commitment.diff).length > 0 && (
        <p className="mt-4 text-xs text-ink-muted">
          {Object.keys(commitment.diff).length} изменённых условий
        </p>
      )}
    </article>
  );
}

function ManagerPanel({
  T,
  form,
  setForm,
  onSubmit,
  pending,
}: {
  T: Copy;
  form: ManagerForm;
  setForm: (value: ManagerForm) => void;
  onSubmit: () => void;
  pending: boolean;
}) {
  return (
    <section className="mt-10 border border-brand/30 bg-ink p-5 text-paper md:p-7">
      <div className="flex items-center gap-2">
        <Shield className="h-4 w-4 text-gold" />
        <h2 className="serif text-2xl">{T.manager}</h2>
      </div>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Field
          dark
          label={T.city}
          value={form.city}
          onChange={(v) => setForm({ ...form, city: v })}
        />
        <Field
          dark
          label={T.date}
          type="date"
          value={form.date}
          onChange={(v) => setForm({ ...form, date: v })}
        />
        <Field
          dark
          label={T.duration}
          value={form.duration}
          onChange={(v) => setForm({ ...form, duration: v })}
        />
        <label className="block text-sm text-paper/80">
          <span className="mb-2 block">{T.availabilityState}</span>
          <select
            className="input w-full"
            value={form.availability}
            onChange={(e) =>
              setForm({ ...form, availability: e.target.value as ManagerForm["availability"] })
            }
          >
            <option value="unconfirmed">{T.unconfirmed}</option>
            <option value="confirmed">{T.available}</option>
            <option value="unavailable">{T.unavailable}</option>
          </select>
        </label>
        <Field
          dark
          label={T.amount}
          inputMode="numeric"
          value={form.amount}
          onChange={(v) => setForm({ ...form, amount: v })}
        />
        <Field
          dark
          label={T.currency}
          value={form.currency}
          onChange={(v) => setForm({ ...form, currency: v.toUpperCase() })}
        />
        <Field
          dark
          label={T.paymentReference}
          value={form.paymentReference}
          onChange={(v) => setForm({ ...form, paymentReference: v })}
        />
        <Field
          dark
          label={T.validUntil}
          type="datetime-local"
          value={form.validUntil}
          onChange={(v) => setForm({ ...form, validUntil: v })}
        />
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm text-paper/80">
        <input
          type="checkbox"
          checked={form.paymentVerified}
          onChange={(e) => setForm({ ...form, paymentVerified: e.target.checked })}
        />
        {T.paymentVerified}
      </label>
      <label className="mt-4 block text-sm text-paper/80">
        <span className="mb-2 block">{T.managerNotes}</span>
        <textarea
          className="input min-h-20 w-full"
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
        />
      </label>
      <button className="btn-primary mt-5" disabled={pending} onClick={onSubmit} type="button">
        {pending ? (
          <LoaderCircle className="h-4 w-4 animate-spin" />
        ) : (
          <Check className="h-4 w-4" />
        )}
        {T.addCommitment}
      </button>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-1 break-words">{value}</dd>
    </div>
  );
}
function Field({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  dark = false,
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
  dark?: boolean;
  inputMode?: "numeric" | "text";
}) {
  return (
    <label className={`block text-sm ${dark ? "text-paper/80" : "text-ink-2"}`}>
      <span className="mb-2 block">{label}</span>
      <input
        className="input w-full"
        type={type}
        required={required}
        inputMode={inputMode}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
function Loading() {
  return (
    <div className="mt-10 space-y-3" role="status" aria-busy="true">
      <div className="h-6 w-48 skeleton-luxe" />
      <div className="h-24 w-full skeleton-luxe" />
    </div>
  );
}
function ErrorBox({ text }: { text: string }) {
  return (
    <div className="mt-5 flex items-start gap-3 border border-red-300/40 bg-red-50/50 p-4 text-sm text-red-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      {text}
    </div>
  );
}
function ErrorState({ text, onRetry, T }: { text: string; onRetry: () => void; T: Copy }) {
  return (
    <div className="mt-10 border border-line bg-paper-2/40 p-6">
      <ErrorBox text={text} />
      <button className="btn-secondary mt-5" onClick={onRetry} type="button">
        <RefreshCw className="h-4 w-4" />
        {T.retry}
      </button>
    </div>
  );
}
