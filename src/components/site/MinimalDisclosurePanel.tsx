import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EyeOff, LoaderCircle, LockKeyhole, ShieldCheck } from "lucide-react";
import { useState } from "react";
import {
  minimalDisclosureInspect,
  minimalDisclosureIssue,
  minimalDisclosureRevoke,
} from "@/lib/minimal-disclosure.server";
import {
  DISCLOSURE_AUDIENCES,
  DISCLOSURE_CLAIM_CODES,
  DISCLOSURE_PURPOSES,
  type DisclosureAudience,
  type DisclosureClaimCode,
  type DisclosurePurpose,
} from "@/lib/minimal-disclosure.shared";
import { haptic } from "@/lib/telegram";

type Locale = "ru" | "en" | "ar";

const COPY = {
  ru: {
    title: "Минимальное раскрытие",
    intro:
      "Выдаётся только ограниченное capability для конкретной цели и аудитории. Документы и исходные поля сюда не попадают.",
    claim: "Тип claim",
    audience: "Аудитория",
    purpose: "Цель",
    issuer: "Trusted issuer",
    evidence: "Digest подтверждения",
    evidenceHint: "Формат sha256:…; только digest, не документ и не персональные данные.",
    expiry: "Действует до",
    issue: "Выдать capability",
    inspect: "Проверить capability",
    capability: "Capability ID",
    revoke: "Отозвать",
    reason: "Причина отзыва",
    unavailable: "Disclosure временно недоступен.",
    issuerError: "Issuer не входит в TRUSTED_DISCLOSURE_ISSUERS. Ничего не выдано.",
    load: "Загружаем disclosure…",
    retry: "Повторить",
    noCapability: "Capability ещё не выбран.",
    revoked: "Отозван",
    active: "Активен до",
  },
  en: {
    title: "Minimal disclosure",
    intro:
      "Only a purpose- and audience-bound capability is issued. Documents and source fields never enter this form.",
    claim: "Claim type",
    audience: "Audience",
    purpose: "Purpose",
    issuer: "Trusted issuer",
    evidence: "Evidence digest",
    evidenceHint: "Use sha256:… only — never a document or personal data.",
    expiry: "Expires at",
    issue: "Issue capability",
    inspect: "Inspect capability",
    capability: "Capability ID",
    revoke: "Revoke",
    reason: "Revocation reason",
    unavailable: "Disclosure is temporarily unavailable.",
    issuerError: "Issuer is not in TRUSTED_DISCLOSURE_ISSUERS. Nothing was issued.",
    load: "Loading disclosure…",
    retry: "Retry",
    noCapability: "No capability selected.",
    revoked: "Revoked",
    active: "Active until",
  },
  ar: {
    title: "الإفصاح الأدنى",
    intro:
      "يتم إصدار صلاحية محددة للغرض والجمهور فقط. لا تدخل المستندات أو الحقول الأصلية إلى هذا النموذج.",
    claim: "نوع المطالبة",
    audience: "الجمهور",
    purpose: "الغرض",
    issuer: "الجهة الموثوقة",
    evidence: "بصمة الدليل",
    evidenceHint: "استخدم sha256:… فقط، وليس مستنداً أو بيانات شخصية.",
    expiry: "ينتهي في",
    issue: "إصدار الصلاحية",
    inspect: "فحص الصلاحية",
    capability: "معرّف الصلاحية",
    revoke: "إلغاء",
    reason: "سبب الإلغاء",
    unavailable: "الإفصاح غير متاح مؤقتاً.",
    issuerError: "الجهة غير موجودة في TRUSTED_DISCLOSURE_ISSUERS. لم يتم الإصدار.",
    load: "جارٍ تحميل الإفصاح…",
    retry: "إعادة المحاولة",
    noCapability: "لم يتم اختيار صلاحية.",
    revoked: "ملغاة",
    active: "نشطة حتى",
  },
} as const;

function token(prefix: string): string {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}`;
  return `${prefix}-${id}`;
}

function defaultExpiry(): string {
  const value = new Date(Date.now() + 60 * 60 * 1000);
  const offset = value.getTimezoneOffset();
  return new Date(value.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

export function MinimalDisclosurePanel({
  caseId,
  initData,
  locale = "en",
}: {
  caseId: string;
  initData: string;
  locale?: Locale;
}) {
  const t = COPY[locale];
  const queryClient = useQueryClient();
  const [claimCode, setClaimCode] = useState<DisclosureClaimCode>(DISCLOSURE_CLAIM_CODES[0]);
  const [audience, setAudience] = useState<DisclosureAudience>("guest");
  const [purpose, setPurpose] = useState<DisclosurePurpose>(DISCLOSURE_PURPOSES[0]);
  const [issuerRef, setIssuerRef] = useState("");
  const [evidenceDigest, setEvidenceDigest] = useState("");
  const [expiresAt, setExpiresAt] = useState(defaultExpiry);
  const [capabilityId, setCapabilityId] = useState("");
  const [reason, setReason] = useState("");
  const queryKey = ["minimal-disclosure", caseId, capabilityId];
  const inspection = useQuery({
    queryKey,
    queryFn: () => minimalDisclosureInspect({ data: { initData, capabilityId } }),
    enabled: Boolean(initData && capabilityId),
    retry: false,
  });
  const issue = useMutation({
    mutationFn: () =>
      minimalDisclosureIssue({
        data: {
          initData,
          caseId,
          claimCode,
          audience,
          purpose,
          evidenceDigest,
          issuerRef,
          expiresAt: new Date(expiresAt).toISOString(),
          idempotencyKey: token("disclosure"),
        },
      }),
    onSuccess: (result) => {
      setCapabilityId(result.capability.capabilityId);
      void queryClient.invalidateQueries({ queryKey: ["minimal-disclosure", caseId] });
      haptic.success();
    },
  });
  const revoke = useMutation({
    mutationFn: () =>
      minimalDisclosureRevoke({
        data: { initData, capabilityId, reason, idempotencyKey: token("revoke") },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
      setReason("");
      haptic.success();
    },
  });

  return (
    <section
      className="mt-8 rounded-2xl border border-brand/30 bg-ink p-5 text-paper md:p-7"
      aria-labelledby="minimal-disclosure-title"
    >
      <div className="flex items-start gap-3">
        <LockKeyhole className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
        <div>
          <h2 id="minimal-disclosure-title" className="serif text-2xl">
            {t.title}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-paper/65">{t.intro}</p>
        </div>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-paper/70">
          {t.claim}
          <select
            className="input mt-1 w-full"
            value={claimCode}
            onChange={(event) => setClaimCode(event.target.value as DisclosureClaimCode)}
          >
            {DISCLOSURE_CLAIM_CODES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-paper/70">
          {t.audience}
          <select
            className="input mt-1 w-full"
            value={audience}
            onChange={(event) => setAudience(event.target.value as DisclosureAudience)}
          >
            {DISCLOSURE_AUDIENCES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-paper/70">
          {t.purpose}
          <select
            className="input mt-1 w-full"
            value={purpose}
            onChange={(event) => setPurpose(event.target.value as DisclosurePurpose)}
          >
            {DISCLOSURE_PURPOSES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-paper/70">
          {t.issuer}
          <input
            className="input mt-1 w-full"
            maxLength={240}
            value={issuerRef}
            onChange={(event) => setIssuerRef(event.target.value)}
          />
        </label>
        <label className="text-xs text-paper/70">
          {t.evidence}
          <input
            className="input mt-1 w-full"
            maxLength={200}
            value={evidenceDigest}
            onChange={(event) => setEvidenceDigest(event.target.value)}
          />
          <span className="mt-1 block text-[11px] text-paper/45">{t.evidenceHint}</span>
        </label>
        <label className="text-xs text-paper/70">
          {t.expiry}
          <input
            className="input mt-1 w-full"
            type="datetime-local"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.target.value)}
          />
        </label>
      </div>
      {issue.isError && <p className="mt-3 text-xs text-red-200">{t.issuerError}</p>}
      <button
        type="button"
        className="btn-primary mt-4"
        disabled={issue.isPending || !issuerRef.trim() || !evidenceDigest.trim()}
        onClick={() => issue.mutate()}
      >
        {issue.isPending ? (
          <LoaderCircle className="h-4 w-4 animate-spin" />
        ) : (
          <ShieldCheck className="h-4 w-4" />
        )}
        {t.issue}
      </button>
      <div className="mt-5 border-t border-paper/15 pt-5">
        <label className="block text-xs text-paper/70">
          {t.capability}
          <input
            className="input mt-1 w-full"
            value={capabilityId}
            onChange={(event) => setCapabilityId(event.target.value.trim())}
          />
        </label>
        <button
          type="button"
          className="btn-secondary btn-compact mt-3"
          disabled={!capabilityId || inspection.isFetching}
          onClick={() => void inspection.refetch()}
        >
          {inspection.isFetching ? (
            <LoaderCircle className="h-4 w-4 animate-spin" />
          ) : (
            <EyeOff className="h-4 w-4" />
          )}
          {t.inspect}
        </button>
        {inspection.data && (
          <div className="mt-4 rounded-xl border border-paper/15 p-3 text-xs text-paper/75">
            {inspection.data.revocation ? (
              <p>
                {t.revoked}: {inspection.data.revocation.reason}
              </p>
            ) : (
              <p>
                {t.active}: {inspection.data.capability.expiresAt}
              </p>
            )}
            <p className="mt-1">
              {inspection.data.capability.claimCode} · {inspection.data.capability.audience} ·{" "}
              {inspection.data.capability.purpose}
            </p>
            {!inspection.data.revocation && (
              <div className="mt-3 flex gap-2">
                <input
                  className="input min-w-0 flex-1"
                  maxLength={500}
                  placeholder={t.reason}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  disabled={revoke.isPending || reason.trim().length < 3}
                  onClick={() => revoke.mutate()}
                >
                  {revoke.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
                  {t.revoke}
                </button>
              </div>
            )}
          </div>
        )}
        {!inspection.data && capabilityId && !inspection.isFetching && (
          <p className="mt-3 text-xs text-paper/55">{t.noCapability}</p>
        )}
      </div>
    </section>
  );
}
