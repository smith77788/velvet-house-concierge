import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Eraser, LockKeyhole, ShieldCheck } from "lucide-react";
import {
  conciergeMemoryDelete,
  conciergeMemoryGet,
  conciergeMemoryOptIn,
  conciergeMemoryWithdraw,
  MEMORY_RETENTION_DAYS,
  type ConciergeMemoryItem,
  type ConciergeMemorySnapshot,
  type MemoryRetentionDays,
} from "@/lib/concierge-memory.server";
import { confirmAction, haptic, waitForInitData } from "@/lib/telegram";

export type ConciergeMemoryLocale = "ru" | "en" | "ar";

const COPY = {
  ru: {
    title: "Память консьержа",
    intro:
      "Сохраняются только ваши явные предпочтения: города, языки и даты. Секреты и свободные заметки не принимаются.",
    optIn: "Включить память",
    optInHint: "Выберите срок. После окончания срока записи удаляются автоматически.",
    retention: "Хранить",
    days: (n: number) => `${n} дн.`,
    enabledUntil: (date: string) => `Память включена до ${date}`,
    withdraw: "Отключить и удалить всё",
    withdrawConfirm: "Отключить память и удалить все сохранённые предпочтения?",
    empty: "Сохранённых предпочтений пока нет.",
    city: (value: string) => `Город: ${value}`,
    language: (value: string) => `Язык: ${value}`,
    date: (from: string, to: string) => `Даты: ${from} — ${to}`,
    locale: (value: string) => `Язык интерфейса: ${value}`,
    delete: "Удалить",
    deleteConfirm: "Удалить это предпочтение?",
    unavailable: "Память временно недоступна. Ничего не было сохранено.",
    auth: "Откройте этот раздел в Telegram, чтобы управлять памятью.",
    error: "Не удалось обновить память. Повторите попытку.",
    loading: "Загружаем настройки памяти…",
  },
  en: {
    title: "Concierge memory",
    intro:
      "Only your explicit preferences are stored: cities, languages and dates. Secrets and free-form notes are rejected.",
    optIn: "Turn on memory",
    optInHint: "Choose a retention period. Records expire and are deleted automatically.",
    retention: "Keep for",
    days: (n: number) => `${n} days`,
    enabledUntil: (date: string) => `Memory is enabled until ${date}`,
    withdraw: "Turn off and delete all",
    withdrawConfirm: "Turn off memory and delete all saved preferences?",
    empty: "No preferences are saved yet.",
    city: (value: string) => `City: ${value}`,
    language: (value: string) => `Language: ${value}`,
    date: (from: string, to: string) => `Dates: ${from} — ${to}`,
    locale: (value: string) => `Interface language: ${value}`,
    delete: "Delete",
    deleteConfirm: "Delete this preference?",
    unavailable: "Memory is temporarily unavailable. Nothing was saved.",
    auth: "Open this section in Telegram to manage memory.",
    error: "Memory could not be updated. Try again.",
    loading: "Loading memory settings…",
  },
  ar: {
    title: "ذاكرة الكونسيرج",
    intro:
      "يتم حفظ تفضيلاتك الصريحة فقط: المدن واللغات والتواريخ. يتم رفض الأسرار والملاحظات الحرة.",
    optIn: "تفعيل الذاكرة",
    optInHint: "اختر مدة الاحتفاظ. تنتهي السجلات وتحذف تلقائياً.",
    retention: "الاحتفاظ لمدة",
    days: (n: number) => `${n} يوماً`,
    enabledUntil: (date: string) => `الذاكرة مفعّلة حتى ${date}`,
    withdraw: "إيقاف وحذف الكل",
    withdrawConfirm: "إيقاف الذاكرة وحذف كل التفضيلات المحفوظة؟",
    empty: "لا توجد تفضيلات محفوظة بعد.",
    city: (value: string) => `المدينة: ${value}`,
    language: (value: string) => `اللغة: ${value}`,
    date: (from: string, to: string) => `التواريخ: ${from} — ${to}`,
    locale: (value: string) => `لغة الواجهة: ${value}`,
    delete: "حذف",
    deleteConfirm: "حذف هذا التفضيل؟",
    unavailable: "الذاكرة غير متاحة مؤقتاً. لم يتم حفظ أي شيء.",
    auth: "افتح هذا القسم في تيليجرام لإدارة الذاكرة.",
    error: "تعذر تحديث الذاكرة. حاول مرة أخرى.",
    loading: "جارٍ تحميل إعدادات الذاكرة…",
  },
} as const;

type Copy = {
  title: string;
  intro: string;
  optIn: string;
  optInHint: string;
  retention: string;
  days: (n: number) => string;
  enabledUntil: (date: string) => string;
  withdraw: string;
  withdrawConfirm: string;
  empty: string;
  city: (value: string) => string;
  language: (value: string) => string;
  date: (from: string, to: string) => string;
  locale: (value: string) => string;
  delete: string;
  deleteConfirm: string;
  unavailable: string;
  auth: string;
  error: string;
  loading: string;
};

function displayDate(value: string, locale: ConciergeMemoryLocale): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value.slice(0, 10) : parsed.toLocaleDateString(locale);
}

function itemLabel(item: ConciergeMemoryItem, t: Copy): string {
  if (item.value.kind === "city") return t.city(item.value.citySlug);
  if (item.value.kind === "language") return t.language(item.value.language);
  if (item.value.kind === "locale") return t.locale(item.value.locale);
  return t.date(item.value.from, item.value.to);
}

export function ConciergeMemoryLoading({ label }: { label: string }) {
  return (
    <section className="app-card mt-6" aria-busy="true" aria-label={label}>
      <div className="flex items-center gap-2 text-ink-muted text-[14px]">
        <LockKeyhole size={17} aria-hidden="true" />
        {label}
      </div>
    </section>
  );
}

export function ConciergeMemoryError({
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
      <button type="button" className="btn-secondary mt-4" onClick={onRetry}>
        {retry}
      </button>
    </section>
  );
}

export function ConciergeMemoryReady({
  data,
  locale = "en",
  pending = false,
  error = false,
  onOptIn,
  onWithdraw,
  onDelete,
}: {
  data: ConciergeMemorySnapshot;
  locale?: ConciergeMemoryLocale;
  pending?: boolean;
  error?: boolean;
  onOptIn: (retentionDays: MemoryRetentionDays) => void;
  onWithdraw: () => void;
  onDelete: (itemId: string) => void;
}) {
  const t = COPY[locale];
  const [retentionDays, setRetentionDays] = useState<MemoryRetentionDays>(30);
  if (!data.available) {
    return (
      <section className="app-card mt-6" role="status">
        <div className="flex items-start gap-3">
          <LockKeyhole className="mt-0.5 text-ink-muted" size={19} aria-hidden="true" />
          <p className="text-[14px] text-ink-2">{t.unavailable}</p>
        </div>
      </section>
    );
  }

  const enabled = !!data.consent?.enabled;
  return (
    <section className="app-card mt-6" aria-labelledby="concierge-memory-title">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 text-brand" size={20} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 id="concierge-memory-title" className="display-sm text-ink">
            {t.title}
          </h2>
          <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">{t.intro}</p>
        </div>
      </div>

      {!enabled ? (
        <div className="mt-5 rounded-2xl border border-line bg-surface-2 p-4">
          <p className="text-[13px] font-medium text-ink-2">{t.optInHint}</p>
          <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label={t.retention}>
            {MEMORY_RETENTION_DAYS.map((days) => (
              <button
                key={days}
                type="button"
                role="radio"
                aria-checked={retentionDays === days}
                className={retentionDays === days ? "chip chip-active" : "chip"}
                disabled={pending}
                onClick={() => setRetentionDays(days)}
              >
                {t.days(days)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn-primary mt-4"
            disabled={pending}
            onClick={() => onOptIn(retentionDays)}
          >
            <ShieldCheck size={16} aria-hidden="true" />
            {t.optIn}
          </button>
        </div>
      ) : (
        <>
          <p className="mt-5 flex items-center gap-2 text-[12px] text-ink-muted">
            <CalendarClock size={15} aria-hidden="true" />
            {data.consent?.expiresAt
              ? t.enabledUntil(displayDate(data.consent.expiresAt, locale))
              : null}
          </p>
          <div className="mt-4 divide-y divide-line rounded-2xl border border-line">
            {data.items.length === 0 ? (
              <p className="p-4 text-[13px] text-ink-muted">{t.empty}</p>
            ) : (
              data.items.map((item) => (
                <div key={item.id} className="flex items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-medium text-ink">{itemLabel(item, t)}</p>
                    <p className="mt-1 text-[11px] text-ink-muted">
                      {t.enabledUntil(displayDate(item.expiresAt, locale))}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary shrink-0"
                    disabled={pending}
                    aria-label={`${t.delete}: ${itemLabel(item, t)}`}
                    onClick={() => onDelete(item.id)}
                  >
                    <Eraser size={15} aria-hidden="true" />
                    {t.delete}
                  </button>
                </div>
              ))
            )}
          </div>
          <button
            type="button"
            className="btn-secondary mt-4"
            disabled={pending}
            onClick={onWithdraw}
          >
            <Eraser size={16} aria-hidden="true" />
            {t.withdraw}
          </button>
        </>
      )}
      {error && <p className="mt-3 text-[12px] text-signal-danger">{t.error}</p>}
    </section>
  );
}

/** Connected Mini App panel. The server owns auth, consent and deletion scope. */
export function ConciergeMemory({ locale = "en" }: { locale?: ConciergeMemoryLocale }) {
  const t = COPY[locale];
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [mutationError, setMutationError] = useState(false);
  const query = useQuery({
    queryKey: ["concierge-memory"],
    queryFn: async () => {
      const result = await conciergeMemoryGet({ data: { initData: await waitForInitData() } });
      if (!result.ok) throw new Error(result.reason);
      return result.snapshot;
    },
  });

  if (query.isLoading) return <ConciergeMemoryLoading label={t.loading} />;
  if (query.isError || !query.data) {
    return (
      <ConciergeMemoryError
        message={t.error}
        retry={locale === "ru" ? "Повторить" : locale === "ar" ? "إعادة المحاولة" : "Retry"}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const run = async (action: () => Promise<ConciergeMemoryMutationLike>) => {
    setPending(true);
    setMutationError(false);
    const result = await action();
    setPending(false);
    if (!result.ok) {
      setMutationError(true);
      return;
    }
    queryClient.setQueryData(["concierge-memory"], result.snapshot);
    haptic.success();
  };

  return (
    <ConciergeMemoryReady
      data={query.data}
      locale={locale}
      pending={pending}
      error={mutationError}
      onOptIn={(retentionDays) =>
        void run(async () =>
          conciergeMemoryOptIn({ data: { initData: await waitForInitData(), retentionDays } }),
        )
      }
      onWithdraw={() =>
        void (async () => {
          if (!(await confirmAction(t.withdrawConfirm))) return;
          await run(async () =>
            conciergeMemoryWithdraw({ data: { initData: await waitForInitData() } }),
          );
        })()
      }
      onDelete={(itemId) =>
        void (async () => {
          if (!(await confirmAction(t.deleteConfirm))) return;
          await run(async () =>
            conciergeMemoryDelete({ data: { initData: await waitForInitData(), itemId } }),
          );
        })()
      }
    />
  );
}

type ConciergeMemoryMutationLike = { ok: boolean; snapshot?: ConciergeMemorySnapshot };
