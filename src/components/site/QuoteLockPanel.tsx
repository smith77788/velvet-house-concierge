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
  quoteLockCreate,
  quoteLockCreateInvoice,
  quoteLockGet,
  quoteLockRequestPayment,
  quoteLockRefund,
} from "@/lib/quote-lock.server";
import type { QuoteLockState } from "@/server/quote-lock";
import type { RequestRoomView } from "@/server/request-room";
import { haptic, invoiceIsOpen, openInvoice } from "@/lib/telegram";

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
    noQuote:
      "Условия появятся здесь, когда менеджер подтвердит свободное время, сумму и срок действия.",
    create: "Зафиксировать условия",
    creating: "Фиксируем…",
    locked: "Условия зафиксированы",
    paymentPending: "Ожидаем подтверждение оплаты",
    paid: "Оплата получена",
    refundPending: "Возврат в обработке",
    refunded: "Возврат подтверждён",
    expired: "Срок предложения истёк",
    cancelled: "Предложение отменено",
    requestPayment: "Запросить инструкции по оплате",
    requested: "Запрос отправлен менеджеру",
    starsAmount: "Сумма в Telegram Stars",
    starsAmountHint: "Укажите Stars отдельно: конвертация из AED не выполняется автоматически.",
    createInvoice: "Создать Stars-счёт",
    openInvoice: "Оплатить в Telegram Stars",
    invoiceWaiting: "Счёт появится после его создания менеджером.",
    startRefund: "Вернуть оплату через Telegram",
    snapshot: "Хэш снимка",
    validUntil: "Действует до",
    amount: "Сумма",
    managerOnly: "Оплата привязывается только после подтверждения Telegram.",
    waiting: "Следующий шаг станет доступен после действия другой стороны.",
    notReady: "Условия пока нельзя зафиксировать: сначала подтвердите свободное время и условия.",
    error: "Не удалось обновить условия. Обновите страницу и попробуйте снова.",
  },
  en: {
    title: "Secure payment terms",
    intro:
      "Terms are stored as a separate immutable snapshot. After expiry, a payment cannot be bound to this offer.",
    noQuote: "Terms appear here once the manager confirms the time, amount and expiry.",
    create: "Lock terms",
    creating: "Locking…",
    locked: "Terms locked",
    paymentPending: "Waiting for payment confirmation",
    paid: "Payment received",
    refundPending: "Refund in progress",
    refunded: "Refund confirmed",
    expired: "Offer expired",
    cancelled: "Offer cancelled",
    requestPayment: "Request payment instructions",
    requested: "Request sent to the manager",
    starsAmount: "Telegram Stars amount",
    starsAmountHint:
      "Set Stars explicitly; the app never converts AED or another currency automatically.",
    createInvoice: "Create Stars invoice",
    openInvoice: "Pay with Telegram Stars",
    invoiceWaiting: "The invoice appears after the manager creates it.",
    startRefund: "Refund through Telegram",
    snapshot: "Snapshot hash",
    validUntil: "Valid until",
    amount: "Amount",
    managerOnly: "The payment is bound only after Telegram confirms it.",
    waiting: "The next step becomes available after the other side acts.",
    notReady: "Terms cannot be locked yet: confirm availability and terms first.",
    error: "The terms could not be updated. Refresh the page and try again.",
  },
  ar: {
    title: "تثبيت آمن للعرض والدفع",
    intro: "يتم حفظ الشروط في لقطة ثابتة. بعد انتهاء الصلاحية لا يمكن ربط الدفع بهذا العرض.",
    noQuote: "تظهر الشروط هنا بعد أن يؤكد المدير الوقت والمبلغ وتاريخ الانتهاء.",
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
    starsAmount: "مبلغ Telegram Stars",
    starsAmountHint: "أدخل مبلغ Stars صراحةً؛ لا يتم تحويل AED أو أي عملة أخرى تلقائياً.",
    createInvoice: "إنشاء فاتورة Stars",
    openInvoice: "الدفع عبر Telegram Stars",
    invoiceWaiting: "تظهر الفاتورة بعد إنشائها من المدير.",
    startRefund: "استرداد الدفع عبر Telegram",
    snapshot: "هاش اللقطة",
    validUntil: "صالح حتى",
    amount: "المبلغ",
    managerOnly: "لا يُربط الدفع إلا بعد تأكيد Telegram.",
    waiting: "تتوفر الخطوة التالية بعد إجراء الطرف الآخر.",
    notReady: "لا يمكن تثبيت العرض بعد: أكد التوفر والشروط أولاً.",
    error: "تعذر تحديث العرض. حدّث الصفحة وحاول مرة أخرى.",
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
  const [starsAmount, setStarsAmount] = useState("");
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
          starsAmount: Number(starsAmount),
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
  const createInvoice = useMutation({
    mutationFn: () =>
      quoteLockCreateInvoice({
        data: {
          initData,
          requestId,
          quoteId: quote?.id ?? "",
          idempotencyKey: makeQuoteKey("invoice"),
        },
      }),
    onSuccess: (result) => {
      if (result.ok) haptic.success();
      invalidate();
    },
  });
  const startRefund = useMutation({
    mutationFn: () =>
      quoteLockRefund({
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

  if (!ready || query.isPending) return <QuoteLockSkeleton />;
  if (query.isError || (query.data && !query.data.ok)) return <QuoteError text={T.error} />;

  const canCreate =
    manager &&
    !quote &&
    active?.availability === "confirmed" &&
    active.amountMinor !== null &&
    !!active.currency &&
    !!active.validUntil &&
    Date.parse(active.validUntil) > Date.now() &&
    Number.isSafeInteger(Number(starsAmount)) &&
    Number(starsAmount) >= 1 &&
    Number(starsAmount) <= 100_000;
  const Icon = quote ? STATE_ICON[quote.state] : LockKeyhole;
  const invoiceAvailable =
    !!quote?.starsInvoiceLink &&
    !!quote.starsInvoiceExpiresAt &&
    Date.parse(quote.starsInvoiceExpiresAt) > Date.now();
  const pending =
    create.isPending ||
    requestPayment.isPending ||
    createInvoice.isPending ||
    startRefund.isPending;

  return (
    <section
      className="mt-8 border border-gold-line rounded-2xl bg-paper-2/40 p-5 md:p-7"
      aria-live="polite"
    >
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
          {manager && (
            <label className="mt-4 block text-sm text-ink-2">
              <span className="mb-2 block">{T.starsAmount}</span>
              <input
                className="input w-full"
                inputMode="numeric"
                min={1}
                max={100_000}
                value={starsAmount}
                onChange={(event) => setStarsAmount(event.target.value.replace(/\D/g, ""))}
                placeholder="150"
              />
              <span className="mt-2 block text-xs text-ink-muted">{T.starsAmountHint}</span>
            </label>
          )}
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
            <Info label={T.starsAmount} value={`${quote.snapshot.starsAmount ?? "—"} XTR`} />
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
                label="Telegram charge"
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
          {manager &&
            (quote.state === "locked" || quote.state === "payment_pending") &&
            !invoiceAvailable && (
              <div className="mt-5 rounded-xl border border-brand/30 bg-ink p-4 text-paper">
                <button
                  className="btn-primary mt-4"
                  disabled={pending || quote.snapshot.starsAmount === null}
                  onClick={() => createInvoice.mutate()}
                  type="button"
                >
                  {createInvoice.isPending ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <LockKeyhole className="h-4 w-4" />
                  )}
                  {T.createInvoice}
                </button>
              </div>
            )}
          {quote.state === "payment_pending" && invoiceAvailable && (
            <a
              className="btn-primary mt-5"
              href={quote.starsInvoiceLink ?? undefined}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                const link = quote.starsInvoiceLink;
                if (!link) return;
                // The sheet is already up: a second one would not open.
                if (invoiceIsOpen()) return void e.preventDefault();
                haptic.tap();
                // Inside Telegram the native payment sheet opens over the room,
                // and the state is re-read the moment it closes instead of on
                // the next 5-second poll. Elsewhere the t.me link opens as is.
                try {
                  if (!openInvoice(link, () => invalidate())) return;
                  e.preventDefault();
                } catch {
                  /* the client rejected the link: follow it instead */
                }
              }}
            >
              <CheckCircle2 className="h-4 w-4" />
              {T.openInvoice}
            </a>
          )}
          {quote.state === "payment_pending" && !invoiceAvailable && !manager && (
            <p className="mt-5 text-sm text-ink-muted">{T.invoiceWaiting}</p>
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
        </>
      )}
      {quote?.state === "payment_pending" && !manager && (
        <p className="mt-5 text-sm text-ink-muted">{T.waiting}</p>
      )}
      {(create.data && !create.data.ok) ||
      (requestPayment.data && !requestPayment.data.ok) ||
      (createInvoice.data && !createInvoice.data.ok) ||
      (startRefund.data && !startRefund.data.ok) ? (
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
