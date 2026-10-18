import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Database, Eraser, LoaderCircle, Shield } from "lucide-react";
import {
  privacyEraseChatHistory,
  privacyGet,
  privacySetTtl,
  type PrivacyEraseReceipt,
} from "@/lib/privacy.server";
import { confirmAction, getInitData, haptic, waitForInitData } from "@/lib/telegram";
import { useI18n } from "@/lib/i18n";
import type { ChatRetentionPolicy, MyDataSummary } from "@/server/privacy";

export const PRIVACY_COPY = {
  ru: {
    title: "Центр приватности",
    intro: "Вы управляете сроком хранения переписки. Платежи и заявки не удаляются этой кнопкой.",
    retention: "Срок хранения чатов",
    keep: "До ручного удаления",
    day: "1 день",
    week: "7 дней",
    month: "30 дней",
    inventory: "Что хранится",
    requests: "Заявки",
    chats: "Чаты",
    messages: "Сообщения",
    payments: "Платёжные записи",
    access: "Действующий доступ",
    erase: "Очистить историю чатов",
    eraseHint:
      "Будут удалены сообщения в чатах с моделями и concierge, а также устаревшие relay-ссылки и указатели активного чата. Аккаунт, заявки и оплаты останутся.",
    confirm: "Очистить историю чатов? Это действие нельзя отменить.",
    done: (n: number, noOp: boolean) =>
      noOp
        ? "История уже была пустой. Новых сообщений для удаления не найдено."
        : `История очищена. Удалено сообщений: ${n}.`,
    receipt: (id: string) => `Квитанция операции: ${id}`,
    unavailable: "Настройки приватности временно недоступны.",
    retry: "Повторить",
    processing: "Обрабатываем…",
  },
  en: {
    title: "Privacy control center",
    intro: "You control chat retention. Payments and requests are not removed by this action.",
    retention: "Chat retention",
    keep: "Until I delete it",
    day: "1 day",
    week: "7 days",
    month: "30 days",
    inventory: "What is stored",
    requests: "Requests",
    chats: "Chats",
    messages: "Messages",
    payments: "Payment records",
    access: "Active access",
    erase: "Erase chat history",
    eraseHint:
      "Messages in model and concierge chats, stale relay links and owned active-chat pointers will be erased. Your account, requests and payments remain.",
    confirm: "Erase chat history? This cannot be undone.",
    done: (n: number, noOp: boolean) =>
      noOp
        ? "History was already empty. No new messages were found."
        : `History erased. Messages removed: ${n}.`,
    receipt: (id: string) => `Operation receipt: ${id}`,
    unavailable: "Privacy controls are temporarily unavailable.",
    retry: "Retry",
    processing: "Processing…",
  },
  ar: {
    title: "مركز الخصوصية",
    intro: "يمكنك التحكم في مدة حفظ المحادثات. لا يتم حذف المدفوعات والطلبات بهذا الإجراء.",
    retention: "مدة حفظ المحادثات",
    keep: "حتى الحذف اليدوي",
    day: "يوم واحد",
    week: "7 أيام",
    month: "30 يوماً",
    inventory: "ما يتم حفظه",
    requests: "الطلبات",
    chats: "المحادثات",
    messages: "الرسائل",
    payments: "سجلات الدفع",
    access: "الوصول النشط",
    erase: "مسح سجل المحادثات",
    eraseHint:
      "سيتم مسح رسائل محادثات النماذج والكونسيرج وروابط التوجيه القديمة ومؤشرات المحادثة النشطة الخاصة بك. الحساب والطلبات والمدفوعات تبقى.",
    confirm: "مسح سجل المحادثات؟ لا يمكن التراجع عن ذلك.",
    done: (n: number, noOp: boolean) =>
      noOp
        ? "السجل فارغ بالفعل. لم يتم العثور على رسائل جديدة."
        : `تم مسح السجل. الرسائل المحذوفة: ${n}.`,
    receipt: (id: string) => `إيصال العملية: ${id}`,
    unavailable: "إعدادات الخصوصية غير متاحة مؤقتاً.",
    retry: "إعادة المحاولة",
    processing: "جارٍ التنفيذ…",
  },
} as const;

type Copy = {
  [K in keyof (typeof PRIVACY_COPY)["en"]]: (typeof PRIVACY_COPY)["en"][K] extends (
    ...args: infer A
  ) => infer R
    ? (...args: A) => R
    : string;
};
export type PrivacyCenterData = {
  summary: MyDataSummary;
  retentionPolicy: ChatRetentionPolicy;
};

const TTL = [
  { days: 0, key: "keep" },
  { days: 1, key: "day" },
  { days: 7, key: "week" },
  { days: 30, key: "month" },
] as const;

export function PrivacyControlCenterLoading({ label }: { label: string }) {
  return (
    <section className="app-card mt-6" aria-busy="true" aria-label={label}>
      <div className="flex items-center gap-2 text-ink-muted text-[14px]">
        <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> {label}
      </div>
    </section>
  );
}

export function PrivacyControlCenterError({
  message,
  retry,
  onRetry,
}: {
  message: string;
  retry: string;
  onRetry: () => void;
}) {
  return (
    <section className="app-card mt-6" role="alert">
      <p className="text-[14px] text-ink-2">{message}</p>
      <button className="btn-secondary btn-compact mt-3" onClick={onRetry} type="button">
        {retry}
      </button>
    </section>
  );
}

export function PrivacyControlCenterReady({
  data,
  t,
  ttlPending,
  ttlError,
  erasePending,
  eraseError,
  receipt,
  onSetTtl,
  onErase,
}: {
  data: PrivacyCenterData;
  t: Copy;
  ttlPending: boolean;
  ttlError: boolean;
  erasePending: boolean;
  eraseError: boolean;
  receipt: PrivacyEraseReceipt | null;
  onSetTtl: (days: number) => void;
  onErase: () => void;
}) {
  const { summary, retentionPolicy } = data;
  return (
    <section className="app-card mt-6" aria-labelledby="privacy-center-title">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand/10 text-brand">
          <Shield className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <h2 id="privacy-center-title" className="display-sm text-ink">
            {t.title}
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">{t.intro}</p>
        </div>
      </div>

      <div className="mt-5">
        <p className="text-[13px] font-medium text-ink-2">{t.retention}</p>
        <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label={t.retention}>
          {TTL.map((choice) => {
            const active = summary.chatTtlDays === choice.days;
            return (
              <button
                key={choice.days}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={ttlPending || erasePending}
                className={`chip [--chip-h:2.4rem] ${active ? "bg-ink text-paper" : ""}`}
                onClick={() => onSetTtl(choice.days)}
              >
                {active && <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />}
                {t[choice.key]}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[12px] text-ink-muted">{retentionPolicy.description}</p>
        {ttlPending && <p className="mt-2 text-[12px] text-ink-muted">{t.processing}</p>}
        {ttlError && <p className="mt-2 text-[13px] text-rose-700">{t.unavailable}</p>}
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <div className="flex items-center gap-2 text-[13px] font-medium text-ink-2">
          <Database className="h-4 w-4" aria-hidden="true" /> {t.inventory}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
          {[
            [t.requests, summary.requests],
            [t.chats, summary.chats],
            [t.messages, summary.chatMessages + summary.conciergeMessages],
            [t.payments, summary.payments],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-xl bg-paper-2 px-3 py-2">
              <dt className="text-ink-muted">{label}</dt>
              <dd className="mt-1 text-lg text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-[12px] text-ink-muted">
          {t.access}: {summary.accessGrants}
        </p>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <p className="text-[13px] leading-relaxed text-ink-muted">{t.eraseHint}</p>
        <button
          type="button"
          className="btn-secondary btn-compact mt-3 text-[var(--destructive)]"
          disabled={erasePending || ttlPending}
          onClick={onErase}
        >
          <Eraser className="h-4 w-4" aria-hidden="true" />
          {erasePending ? t.processing : t.erase}
        </button>
        {eraseError && <p className="mt-2 text-[13px] text-rose-700">{t.unavailable}</p>}
        {receipt && (
          <p className="mt-2 text-[12px] text-ink-muted" role="status">
            {t.done(receipt.deleted.total, receipt.noOp)} {t.receipt(receipt.receiptId)}
          </p>
        )}
      </div>
    </section>
  );
}

export function PrivacyControlCenter() {
  const { locale } = useI18n();
  const t = PRIVACY_COPY[locale] ?? PRIVACY_COPY.en;
  const qc = useQueryClient();
  const [receipt, setReceipt] = useState<PrivacyEraseReceipt | null>(null);
  const init = async () => getInitData() || (await waitForInitData(5000));
  const privacy = useQuery({
    queryKey: ["privacy-center"],
    queryFn: () => privacyGet({ data: { initData: getInitData() } }),
    staleTime: 30_000,
  });
  const setTtl = useMutation({
    mutationFn: async (days: number) => {
      const result = await privacySetTtl({ data: { initData: await init(), days } });
      if (!result.ok) throw new Error("Privacy settings unavailable");
      return result;
    },
    onSuccess: () => {
      haptic.success();
      void qc.invalidateQueries({ queryKey: ["privacy-center"] });
    },
  });
  const erase = useMutation({
    mutationFn: async () => {
      const result = await privacyEraseChatHistory({
        data: { initData: await init(), confirm: true },
      });
      if (!result.ok) throw new Error("Privacy erase unavailable");
      return result;
    },
    onSuccess: (result) => {
      haptic.success();
      setReceipt(result.receipt);
      void qc.invalidateQueries({ queryKey: ["privacy-center"] });
    },
  });

  if (privacy.isLoading) return <PrivacyControlCenterLoading label={t.processing} />;
  if (privacy.isError || !privacy.data?.ok) {
    return (
      <PrivacyControlCenterError
        message={t.unavailable}
        retry={t.retry}
        onRetry={() => void privacy.refetch()}
      />
    );
  }

  return (
    <PrivacyControlCenterReady
      data={{ summary: privacy.data.summary, retentionPolicy: privacy.data.retentionPolicy }}
      t={t}
      ttlPending={setTtl.isPending}
      ttlError={setTtl.isError}
      erasePending={erase.isPending}
      eraseError={erase.isError}
      receipt={receipt}
      onSetTtl={(days) => setTtl.mutate(days)}
      onErase={() => {
        void confirmAction(t.confirm).then((confirmed) => {
          if (confirmed) erase.mutate();
        });
      }}
    />
  );
}
