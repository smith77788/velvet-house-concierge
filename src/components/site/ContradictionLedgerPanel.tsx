import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, LoaderCircle, ShieldAlert } from "lucide-react";
import { useState } from "react";
import {
  contradictionLedgerRead,
  contradictionLedgerRecordClaim,
  contradictionLedgerResolve,
} from "@/lib/contradiction-ledger.server";
import type {
  ContradictionLedgerSnapshot,
  LedgerClaimKey,
  LedgerSourceKind,
} from "@/server/contradiction-ledger";
import { haptic } from "@/lib/telegram";

type Locale = "ru" | "en" | "ar";

const KEYS: readonly LedgerClaimKey[] = [
  "availability.window",
  "service.scope",
  "quote.amount",
  "quote.currency",
  "consent.status",
];
const SOURCES: readonly LedgerSourceKind[] = ["guest", "profile", "manager", "system"];

const COPY = {
  ru: {
    title: "Ledger противоречий",
    intro:
      "Только fingerprint и служебные данные. Открытое противоречие блокирует связанные действия до решения менеджера.",
    blocked: (actions: string) => `Заблокировано: ${actions}`,
    none: "Противоречий не обнаружено.",
    open: "Открыто",
    resolved: "Разрешено",
    dismissed: "Отклонено",
    claim: "Зафиксировать claim",
    key: "Поле",
    value: "Значение для fingerprint",
    source: "Источник",
    digest: "Digest источника",
    digestHint: "Не вставляйте сюда документы или персональные данные.",
    add: "Добавить claim",
    claims: "Claims",
    fingerprint: "fingerprint",
    actions: "Действия",
    resolution: "Решение",
    reason: "Причина решения",
    select: "Выбранный claim",
    resolve: "Разрешить",
    dismiss: "Отклонить",
    refresh: "Обновить",
    retry: "Повторить",
    loading: "Загружаем ledger…",
    unavailable: "Ledger временно недоступен.",
    required: "Заполните значение, digest и причину.",
  },
  en: {
    title: "Contradiction ledger",
    intro:
      "Only fingerprints and operational metadata are retained. Open contradictions block affected actions until a manager decides.",
    blocked: (actions: string) => `Blocked: ${actions}`,
    none: "No contradictions found.",
    open: "Open",
    resolved: "Resolved",
    dismissed: "Dismissed",
    claim: "Record a claim",
    key: "Field",
    value: "Value to fingerprint",
    source: "Source",
    digest: "Source digest",
    digestHint: "Do not paste documents or personal data here.",
    add: "Add claim",
    claims: "Claims",
    fingerprint: "fingerprint",
    actions: "Actions",
    resolution: "Decision",
    reason: "Decision reason",
    select: "Selected claim",
    resolve: "Resolve",
    dismiss: "Dismiss",
    refresh: "Refresh",
    retry: "Retry",
    loading: "Loading ledger…",
    unavailable: "Ledger is temporarily unavailable.",
    required: "Enter a value, digest and reason.",
  },
  ar: {
    title: "سجل التناقضات",
    intro:
      "يتم الاحتفاظ ببصمات البيانات الوصفية فقط. التناقض المفتوح يحظر الإجراءات المتأثرة حتى يقرر المدير.",
    blocked: (actions: string) => `محظور: ${actions}`,
    none: "لم يتم العثور على تناقضات.",
    open: "مفتوح",
    resolved: "تم الحل",
    dismissed: "تم الرفض",
    claim: "تسجيل claim",
    key: "الحقل",
    value: "القيمة للبصمة",
    source: "المصدر",
    digest: "بصمة المصدر",
    digestHint: "لا تلصق مستندات أو بيانات شخصية هنا.",
    add: "إضافة claim",
    claims: "Claims",
    fingerprint: "البصمة",
    actions: "الإجراءات",
    resolution: "القرار",
    reason: "سبب القرار",
    select: "الـ claim المختار",
    resolve: "حل",
    dismiss: "رفض",
    refresh: "تحديث",
    retry: "إعادة المحاولة",
    loading: "جارٍ تحميل السجل…",
    unavailable: "السجل غير متاح مؤقتاً.",
    required: "أدخل القيمة والبصمة والسبب.",
  },
} as const;

type Copy = (typeof COPY)[Locale];

const labels: Record<Locale, Record<LedgerClaimKey | LedgerSourceKind, string>> = {
  ru: {
    "availability.window": "Окно доступности",
    "service.scope": "Состав услуги",
    "quote.amount": "Сумма quote",
    "quote.currency": "Валюта quote",
    "consent.status": "Статус согласия",
    guest: "Гость",
    profile: "Анкета",
    manager: "Менеджер",
    system: "Система",
  },
  en: {
    "availability.window": "Availability window",
    "service.scope": "Service scope",
    "quote.amount": "Quote amount",
    "quote.currency": "Quote currency",
    "consent.status": "Consent status",
    guest: "Guest",
    profile: "Profile",
    manager: "Manager",
    system: "System",
  },
  ar: {
    "availability.window": "نافذة التوفر",
    "service.scope": "نطاق الخدمة",
    "quote.amount": "قيمة العرض",
    "quote.currency": "عملة العرض",
    "consent.status": "حالة الموافقة",
    guest: "الضيف",
    profile: "الملف",
    manager: "المدير",
    system: "النظام",
  },
};

function token(prefix: string): string {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}`;
  return `${prefix}-${id}`;
}

function statusLabel(status: "open" | "resolved" | "dismissed", t: Copy): string {
  return status === "open" ? t.open : status === "resolved" ? t.resolved : t.dismissed;
}

function Snapshot({
  snapshot,
  locale,
  t,
  onResolve,
  pending,
}: {
  snapshot: ContradictionLedgerSnapshot;
  locale: Locale;
  t: Copy;
  onResolve: (input: {
    contradictionId: string;
    status: "resolved" | "dismissed";
    selectedClaimId: string | null;
    reason: string;
  }) => void;
  pending: boolean;
}) {
  const [selectedClaim, setSelectedClaim] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const l = labels[locale];
  const claimById = new Map(snapshot.claims.map((claim) => [claim.claimId, claim]));
  return (
    <div className="mt-5 space-y-4">
      {snapshot.contradictions.length === 0 ? (
        <p className="text-sm text-ink-muted">{t.none}</p>
      ) : (
        snapshot.contradictions.map((contradiction) => {
          const reason = reasons[contradiction.contradictionId] ?? "";
          const selected = selectedClaim[contradiction.contradictionId] ?? "";
          const open = contradiction.status === "open";
          return (
            <article
              key={contradiction.contradictionId}
              className="rounded-2xl border border-line p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm text-ink">{l[contradiction.key]}</strong>
                <span className="rounded-full border border-line px-2 py-1 text-[11px] text-ink-muted">
                  {statusLabel(contradiction.status, t)}
                </span>
              </div>
              <p className="mt-2 text-xs text-ink-muted">
                {t.actions}: {contradiction.affectedActions.join(", ")}
              </p>
              <div className="mt-3 space-y-2">
                {contradiction.claimIds.map((claimId) => {
                  const claim = claimById.get(claimId);
                  if (!claim) return null;
                  return (
                    <label
                      key={claimId}
                      className="flex items-start gap-2 rounded-xl bg-surface-2 p-3 text-xs"
                    >
                      <input
                        type="radio"
                        name={`claim-${contradiction.contradictionId}`}
                        value={claimId}
                        checked={selected === claimId}
                        onChange={() =>
                          setSelectedClaim((state) => ({
                            ...state,
                            [contradiction.contradictionId]: claimId,
                          }))
                        }
                        disabled={!open || pending}
                      />
                      <span className="min-w-0 text-ink-2">
                        <span className="block">
                          {l[claim.sourceKind]} · {claim.observedAt}
                        </span>
                        <span className="mt-1 block break-all text-ink-muted">
                          {t.fingerprint}: {claim.valueFingerprint}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {open && (
                <div className="mt-3 space-y-2">
                  <textarea
                    className="input min-h-16 w-full"
                    maxLength={500}
                    placeholder={t.reason}
                    value={reason}
                    onChange={(event) =>
                      setReasons((state) => ({
                        ...state,
                        [contradiction.contradictionId]: event.target.value,
                      }))
                    }
                    disabled={pending}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn-primary btn-compact"
                      disabled={pending || !selected || reason.trim().length < 3}
                      onClick={() =>
                        onResolve({
                          contradictionId: contradiction.contradictionId,
                          status: "resolved",
                          selectedClaimId: selected,
                          reason,
                        })
                      }
                    >
                      <Check className="h-4 w-4" /> {t.resolve}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-compact"
                      disabled={pending || reason.trim().length < 3}
                      onClick={() =>
                        onResolve({
                          contradictionId: contradiction.contradictionId,
                          status: "dismissed",
                          selectedClaimId: null,
                          reason,
                        })
                      }
                    >
                      {t.dismiss}
                    </button>
                  </div>
                </div>
              )}
            </article>
          );
        })
      )}
    </div>
  );
}

export function ContradictionLedgerPanel({
  caseId,
  initData,
  locale = "en",
}: {
  caseId: string;
  initData: string;
  locale?: Locale;
}) {
  const t = COPY[locale];
  const l = labels[locale];
  const queryClient = useQueryClient();
  const [key, setKey] = useState<LedgerClaimKey>("availability.window");
  const [source, setSource] = useState<LedgerSourceKind>("manager");
  const [value, setValue] = useState("");
  const [digest, setDigest] = useState("");
  const [formError, setFormError] = useState(false);
  const queryKey = ["contradiction-ledger", caseId];
  const query = useQuery({
    queryKey,
    queryFn: () => contradictionLedgerRead({ data: { initData, caseId } }),
    enabled: Boolean(initData && caseId),
    retry: false,
  });
  const update = (snapshot: ContradictionLedgerSnapshot) => {
    queryClient.setQueryData(queryKey, snapshot);
    haptic.success();
  };
  const claim = useMutation({
    mutationFn: () =>
      contradictionLedgerRecordClaim({
        data: {
          initData,
          caseId,
          key,
          value,
          sourceKind: source,
          sourceRefDigest: digest,
          observedAt: new Date().toISOString(),
          idempotencyKey: token("claim"),
        },
      }),
    onSuccess: (result) => {
      update(result.snapshot);
      setValue("");
      setDigest("");
      setFormError(false);
    },
    onError: () => setFormError(true),
  });
  const resolve = useMutation({
    mutationFn: (input: {
      contradictionId: string;
      status: "resolved" | "dismissed";
      selectedClaimId: string | null;
      reason: string;
    }) =>
      contradictionLedgerResolve({
        data: {
          initData,
          caseId,
          ...input,
          idempotencyKey: token("resolution"),
        },
      }),
    onSuccess: (result) => update(result.snapshot),
  });

  if (query.isPending) {
    return (
      <section
        className="mt-8 rounded-2xl border border-brand/30 bg-ink p-5 text-paper"
        aria-busy="true"
      >
        <div className="flex items-center gap-2 text-sm text-paper/75">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          {t.loading}
        </div>
      </section>
    );
  }
  if (query.isError || !query.data) {
    return (
      <section className="mt-8 rounded-2xl border border-line bg-paper-2/40 p-5" role="alert">
        <p className="text-sm text-ink-muted">{t.unavailable}</p>
        <button
          type="button"
          className="btn-secondary btn-compact mt-3"
          onClick={() => void query.refetch()}
        >
          {t.retry}
        </button>
      </section>
    );
  }

  const snapshot = query.data;
  return (
    <section
      className="mt-8 rounded-2xl border border-brand/30 bg-ink p-5 text-paper md:p-7"
      aria-labelledby="contradiction-ledger-title"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-gold" />
            <h2 id="contradiction-ledger-title" className="serif text-2xl">
              {t.title}
            </h2>
          </div>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-paper/65">{t.intro}</p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-compact"
          onClick={() => void query.refetch()}
        >
          {t.refresh}
        </button>
      </div>
      {snapshot.blockedActions.length > 0 && (
        <div
          className="mt-4 flex items-start gap-2 rounded-xl border border-red-300/40 bg-red-950/30 p-3 text-sm text-red-100"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{t.blocked(snapshot.blockedActions.join(", "))}</span>
        </div>
      )}
      <div className="mt-5 rounded-xl border border-paper/15 p-4">
        <h3 className="text-sm font-medium text-paper">{t.claim}</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-paper/70">
            {t.key}
            <select
              className="input mt-1 w-full"
              value={key}
              onChange={(event) => setKey(event.target.value as LedgerClaimKey)}
            >
              {KEYS.map((item) => (
                <option key={item} value={item}>
                  {l[item]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-paper/70">
            {t.source}
            <select
              className="input mt-1 w-full"
              value={source}
              onChange={(event) => setSource(event.target.value as LedgerSourceKind)}
            >
              {SOURCES.map((item) => (
                <option key={item} value={item}>
                  {l[item]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-paper/70">
            {t.value}
            <input
              className="input mt-1 w-full"
              maxLength={240}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
          <label className="text-xs text-paper/70">
            {t.digest}
            <input
              className="input mt-1 w-full"
              maxLength={200}
              value={digest}
              onChange={(event) => setDigest(event.target.value)}
            />
            <span className="mt-1 block text-[11px] text-paper/45">{t.digestHint}</span>
          </label>
        </div>
        {formError && <p className="mt-3 text-xs text-red-200">{t.required}</p>}
        <button
          type="button"
          className="btn-primary mt-4"
          disabled={claim.isPending || !value.trim() || !digest.trim()}
          onClick={() => claim.mutate()}
        >
          {claim.isPending ? (
            <LoaderCircle className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}
          {t.add}
        </button>
      </div>
      <Snapshot
        snapshot={snapshot}
        locale={locale}
        t={t}
        onResolve={(input) => resolve.mutate(input)}
        pending={resolve.isPending}
      />
    </section>
  );
}
