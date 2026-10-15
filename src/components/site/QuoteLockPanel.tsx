import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Clock3,
  Fingerprint,
  LoaderCircle,
  LockKeyhole,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  quoteLockCompleteRefund,
  quoteLockCreate,
  quoteLockGet,
  quoteLockRecordPayment,
  quoteLockRequestPayment,
  quoteLockStartRefund,
} from "@/lib/quote-lock.server";
import type { QuoteLockState } from "@/server/quote-lock";
import type { RequestRoomView } from "@/server/request-room";
import { haptic } from "@/lib/telegram";

type Commitment = RequestRoomView["commitments"][number];

type Props = {
  requestId: string;
  initData: string;
  ready: boolean;
  room: RequestRoomView;
  active: Commitment | null;
  manager: boolean;
  locale: "ru" | "en" | "ar";
};

const COPY = {
  ru: {
    title: "Безопасная фиксация оплаты",
    intro:
      "Цена и условия фиксируются отдельным снимком. После истечения срока оплата не может быть привязана к этому предложению.",
    noQuote: "Quote Lock появится после подтверждённого наличия, суммы и срока действия.",
    create: "Зафиксировать quote",
    creating: "Фиксируем…",
    locked: "Условия зафиксированы",
    paymentPending: "Ожидаем подтверждение оплаты",
    paid: "Оплата привязана к quote",
    refundPending: "Возврат в обработке",
    refunded: "Возврат подтверждён",
    expired: "Срок quote истёк",
    cancelled: "Quote отменён",
    requestPayment: "Запросить инструкции по оплате",
    requested: "Запрос отправлен менеджеру",
    paymentReference: "Reference платежа",
    paymentReferenceHint:
      "Укажите внешний reference после проверки платежа. Мы храним только хэш и последние 4 знака.",
    confirmPayment: "Подтвердить оплату",
    startRefund: "Начать возврат",
    refundReference: "Reference возврата",
    refundReferenceHint: "Сначала выполните возврат у провайдера, затем сохраните его reference.",
    completeRefund: "Подтвердить возврат",
    snapshot: "Хэш снимка",
    validUntil: "Действует до",
    amount: "Сумма",
    managerOnly: "Только менеджер видит payment reference.",
    waiting: "Следующий шаг станет доступен после действия другой стороны.",
    notReady: "Quote пока нельзя зафиксировать: сначала подтвердите наличие и условия.",
    error: "Не удалось обновить quote. Обновите комнату и попробуйте снова.",
  },
  en: {
    title: "Payment-safe quote lock",
    intro:
      "Terms are stored as a separate immutable snapshot. After expiry, a payment cannot be bound to this offer.",
    noQuote: "Quote Lock appears after availability, amount and expiry are confirmed.",
    create: "Lock quote",
    creating: "Locking…",
    locked: "Terms locked",
    paymentPending: "Waiting for payment confirmation",
    paid: "Payment bound to quote",
    refundPending: "Refund in progress",
    refunded: "Refund confirmed",
    expired: "Quote expired",
    cancelled: "Quote cancelled",
    requestPayment: "Request payment instructions",
    requested: "Request sent to the manager",
    paymentReference: "Payment reference",
    paymentReferenceHint:
      "Enter the external reference after checking the payment. Only its hash and last four characters are stored.",
    confirmPayment: "Confirm payment",
    startRefund: "Start refund",
    refundReference: "Refund reference",
    refundReferenceHint: "Complete the provider refund first, then save its reference.",
    completeRefund: "Confirm refund",
    snapshot: "Snapshot hash",
    validUntil: "Valid until",
    amount: "Amount",
    managerOnly: "Only managers can see payment references.",
    waiting: "The next step becomes available after the other side acts.",
    notReady: "Quote cannot be locked yet: confirm availability and terms first.",
    error: "The quote could not be updated. Refresh the room and try again.",
  },
  ar: {
    title: "تثبيت آمن للعرض والدفع",
    intro: "يتم حفظ الشروط في لقطة ثابتة. بعد انتهاء الصلاحية لا يمكن ربط الدفع بهذا العرض.",
    noQuote: "يظهر Quote Lock بعد تأكيد التوفر والمبلغ وتاريخ الانتهاء.",
    create: "تثبيت العرض",
    creating: "جارٍ التثبيت…",
    locked: "تم تثبيت الشروط",
    paymentPending: "بانتظار تأكيد الدفع",
    paid: "تم ربط الدفع بالعرض",
    refundPending: "الاسترداد قيد المعالجة",
    refunded: "تم تأكيد الاسترداد",
    expired: "انتهت صلاحية العرض",
    cancelled: "تم إلغاء العرض",
    requestPayment: "طلب تعليمات الدفع",
    requested: "تم إرسال الطلب إلى المدير",
    paymentReference: "مرجع الدفع",
    paymentReferenceHint:
      "بعد التحقق من الدفع، احفظ المرجع الخارجي. نخزن الهاش وآخر أربعة رموز فقط.",
    confirmPayment: "تأكيد الدفع",
    startRefund: "بدء الاسترداد",
    refundReference: "مرجع الاسترداد",
    refundReferenceHint: "نفّذ الاسترداد لدى المزود أولاً، ثم احفظ مرجعه.",
    completeRefund: "تأكيد الاسترداد",
    snapshot: "هاش اللقطة",
    validUntil: "صالح حتى",
    amount: "المبلغ",
    managerOnly: "المراجع المالية تظهر للمديرين فقط.",
    waiting: "تتوفر الخطوة التالية بعد إجراء الطرف الآخر.",
    notReady: "لا يمكن تثبيت العرض بعد: أكد التوفر والشروط أولاً.",
    error: "تعذر تحديث العرض. حدّث الغرفة وحاول مرة أخرى.",
  },
} as const;

const STATE_ICON: Record<QuoteLockState, typeof LockKeyhole> = {
  locked: LockKeyhole,
  payment_pending: Clock3,
  paid: CheckCircle2,
  refund_pending: RotateCcw,
  refunded: CheckCircle2,
  expired: Clock3,
  cancelled: RotateCcw,
};

type Copy = { readonly [K in keyof (typeof COPY)["ru"]]: string };

function stateLabel(state: QuoteLockState, T: Copy): string {
  const labels: Record<QuoteLockState, keyof typeof COPY.ru> = {
    locked: "locked",
    payment_pending: "paymentPending",
    paid: "paid",
    refund_pending: "refundPending",
    refunded: "refunded",
    expired: "expired",
    cancelled: "cancelled",
  };
  return T[labels[state]];
}

export function QuoteLockPanel({
  requestId,
  initData,
  ready,
  room,
  active,
  manager,
  locale,
}: Props) {
  const T = COPY[locale];
  const qc = useQueryClient();
  const queryKey = ["quote-lock", requestId];
  const [paymentReference, setPaymentReference] = useState("");
  const [refundReference, setRefundReference] = useState("");
  const query = useQuery({
    queryKey,
    queryFn: () => quoteLockGet({ data: { initData, requestId } }),
    enabled: ready,
    retry: false,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });
  const quote = query.data?.ok ? query.data.quote : null;
  const invalidate = () => void qc.invalidateQueries({ queryKey });
  const create = useMutation({
    mutationFn: () =>
      quoteLockCreate({
        data: {
          initData,
          requestId,
          idempotencyKey: makeQuoteKey("create"),
          lines: [
            {
              label: `${room.snapshot.profileName} · ${active?.duration ?? room.snapshot.duration ?? "request"}`,
              amountMinor: active?.amountMinor ?? 0,
            },
          ],
          amountMinor: active?.amountMinor ?? 0,
          currency: active?.currency ?? "",
          validUntil: active?.validUntil ?? "",
        },
      }),
    onSuccess: (result) => {
      if (result.ok) haptic.success();
      invalidate();
    },
  });
  const requestPayment = useMutation({
    mutationFn: () =>
      quoteLockRequestPayment({
        data: {
          initData,
          requestId,
          quoteId: quote?.id ?? "",
          idempotencyKey: makeQuoteKey("pay"),
        },
      }),
    onSuccess: (result) => {
      if (result.ok) haptic.success();
      invalidate();
    },
  });
  const recordPayment = useMutation({
    mutationFn: () =>
      quoteLockRecordPayment({
        data: {
          initData,
          requestId,
          quoteId: quote?.id ?? "",
          idempotencyKey: makeQuoteKey("paid"),
          paymentReference: paymentReference.trim(),
        },
      }),
    onSuccess: (result) => {
      if (result.ok) {
        setPaymentReference("");
        haptic.success();
      }
      invalidate();
    },
  });
  const startRefund = useMutation({
    mutationFn: () =>
      quoteLockStartRefund({
        data: {
          initData,
          requestId,
          quoteId: quote?.id ?? "",
          idempotencyKey: makeQuoteKey("refund"),
        },
      }),
    onSuccess: (result) => {
      if (result.ok) haptic.success();
      invalidate();
    },
  });
  const completeRefund = useMutation({
    mutationFn: () =>
      quoteLockCompleteRefund({
        data: {
          initData,
          requestId,
          quoteId: quote?.id ?? "",
          idempotencyKey: makeQuoteKey("refund-done"),
          refundReference: refundReference.trim(),
        },
      }),
    onSuccess: (result) => {
      if (result.ok) {
        setRefundReference("");
        haptic.success();
      }
      invalidate();
    },
  });

  if (!ready || query.isPending) return <QuoteLockSkeleton />;
  if (query.isError || (query.data && !query.data.ok)) return <QuoteError text={T.error} />;

  const canCreate =
    manager &&
    !quote &&
    active?.availability === "confirmed" &&
    active.amountMinor !== null &&
    !!active.currency &&
    !!active.validUntil &&
    Date.parse(active.validUntil) > Date.now();
  const Icon = quote ? STATE_ICON[quote.state] : LockKeyhole;
  const pending =
    create.isPending ||
    requestPayment.isPending ||
    recordPayment.isPending ||
    startRefund.isPending ||
    completeRefund.isPending;

  return (
    <section className="mt-8 border border-gold-line bg-paper-2/40 p-5 md:p-7" aria-live="polite">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="serif text-2xl text-ink">{T.title}</h2>
            {quote && (
              <span className="rounded-full bg-ink px-2.5 py-1 text-xs text-paper">
                {stateLabel(quote.state, T)}
              </span>
            )}
          </div>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">{T.intro}</p>
        </div>
      </div>

      {!quote ? (
        <div className="mt-5 rounded-xl border border-line bg-paper px-4 py-4">
          <p className="text-sm text-ink-muted">
            {manager ? (canCreate ? T.noQuote : T.notReady) : T.noQuote}
          </p>
          {canCreate && (
            <button
              className="btn-primary mt-4"
              disabled={pending}
              onClick={() => create.mutate()}
              type="button"
            >
              {create.isPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <LockKeyhole className="h-4 w-4" />
              )}
              {create.isPending ? T.creating : T.create}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <Info
              label={T.amount}
              value={`${quote.snapshot.amountMinor} ${quote.snapshot.currency}`}
            />
            <Info
              label={T.validUntil}
              value={new Date(quote.snapshot.validUntil).toLocaleString()}
            />
            <Info
              label={T.snapshot}
              value={quote.snapshotHash.slice(0, 16)}
              icon={<Fingerprint className="h-3.5 w-3.5" />}
            />
            {manager && quote.paymentReferenceLast4 && (
              <Info
                label={T.paymentReference}
                value={`••••${quote.paymentReferenceLast4.slice(-4)}`}
              />
            )}
          </div>
          <p className="mt-4 flex items-start gap-2 text-xs text-ink-muted">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
            {manager ? T.managerOnly : T.waiting}
          </p>

          {quote.state === "locked" && !manager && (
            <button
              className="btn-primary mt-5"
              disabled={pending}
              onClick={() => requestPayment.mutate()}
              type="button"
            >
              {requestPayment.isPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <Clock3 className="h-4 w-4" />
              )}
              {requestPayment.isPending ? T.requested : T.requestPayment}
            </button>
          )}
          {quote.state === "payment_pending" && manager && (
            <div className="mt-5 rounded-xl border border-brand/30 bg-ink p-4 text-paper">
              <label className="block text-sm text-paper/80">
                <span className="mb-2 block">{T.paymentReference}</span>
                <input
                  className="input w-full"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="provider reference"
                />
              </label>
              <p className="mt-2 text-xs text-paper/60">{T.paymentReferenceHint}</p>
              <button
                className="btn-primary mt-4"
                disabled={pending || !paymentReference.trim()}
                onClick={() => recordPayment.mutate()}
                type="button"
              >
                {recordPayment.isPending ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {T.confirmPayment}
              </button>
            </div>
          )}
          {quote.state === "paid" && manager && (
            <button
              className="btn-secondary mt-5"
              disabled={pending}
              onClick={() => startRefund.mutate()}
              type="button"
            >
              {startRefund.isPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <RotateCcw className="h-4 w-4" />
              )}
              {T.startRefund}
            </button>
          )}
          {quote.state === "refund_pending" && manager && (
            <div className="mt-5 rounded-xl border border-amber-300/40 bg-amber-50/70 p-4 text-sm text-amber-950">
              <label className="block">
                <span className="mb-2 block">{T.refundReference}</span>
                <input
                  className="input w-full"
                  value={refundReference}
                  onChange={(e) => setRefundReference(e.target.value)}
                  placeholder="provider refund reference"
                />
              </label>
              <p className="mt-2 text-xs text-amber-950/70">{T.refundReferenceHint}</p>
              <button
                className="btn-primary mt-4"
                disabled={pending || !refundReference.trim()}
                onClick={() => completeRefund.mutate()}
                type="button"
              >
                {completeRefund.isPending ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {T.completeRefund}
              </button>
            </div>
          )}
        </>
      )}
      {quote?.state === "payment_pending" && !manager && (
        <p className="mt-5 text-sm text-ink-muted">{T.waiting}</p>
      )}
      {(create.data && !create.data.ok) ||
      (requestPayment.data && !requestPayment.data.ok) ||
      (recordPayment.data && !recordPayment.data.ok) ||
      (startRefund.data && !startRefund.data.ok) ||
      (completeRefund.data && !completeRefund.data.ok) ? (
        <QuoteError text={T.error} />
      ) : null}
    </section>
  );
}

function Info({ label, value, icon }: { label: string; value: string; icon?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-paper px-3.5 py-3">
      <div className="text-xs text-ink-muted">{label}</div>
      <div className="mt-1 flex items-center gap-1.5 break-all text-sm text-ink">
        {icon}
        {value}
      </div>
    </div>
  );
}

function QuoteLockSkeleton() {
  return <div className="mt-8 h-44 skeleton-luxe" role="status" aria-busy="true" />;
}

function QuoteError({ text }: { text: string }) {
  return (
    <div className="mt-4 rounded-xl border border-red-300/40 bg-red-50/60 p-4 text-sm text-red-900">
      {text}
    </div>
  );
}

function makeQuoteKey(action: string): string {
  return `quote-${action}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
