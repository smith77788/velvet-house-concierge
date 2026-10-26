import { useState } from "react";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { adminProfileQuality, type AdminProfileQuality } from "@/lib/duplicate-intelligence.server";
import { adminSetTrustCheck, adminTrustPassport } from "@/lib/trust-passport.server";
import type {
  TrustPassportCheck,
  TrustPassportCheckKind,
  TrustPassportCheckStatus,
  TrustPassportStatus,
} from "@/server/trust-passport";
import type { TrustRole } from "@/lib/trust-policy";

const STATUS_LABEL: Record<TrustPassportStatus, string> = {
  verified: "Проверено",
  partial: "Частично проверено",
  pending: "На проверке",
  expired: "Истекло",
  revoked: "Отозвано",
  unverified: "Нет подтверждения",
};

const CHECK_LABEL: Record<TrustPassportCheckKind, string> = {
  profile_relationship: "Связь с профилем",
  adult_status: "Возраст 18+",
  publication_consent: "Согласие на публикацию",
  video_presence: "Видео-проверка",
  photo_uniqueness: "Уникальность фото",
};

const CHECK_STATUS: Record<TrustPassportCheckStatus, string> = {
  confirmed: "подтверждено",
  pending: "на проверке",
  expired: "истекло",
  revoked: "отозвано",
  unavailable: "нет подтверждения",
};

const STATUS_TONE: Record<TrustPassportCheckStatus, string> = {
  confirmed: "text-emerald-300",
  pending: "text-amber-200",
  expired: "text-amber-200",
  revoked: "text-rose-300",
  unavailable: "text-ivory/55",
};

/** What «Подтвердить» means for each item, so a manager confirms only what was really checked. */
const CONFIRM_HINT: Record<TrustPassportCheckKind, string> = {
  profile_relationship:
    "Выберите, чья это анкета: агентства, самой модели или менеджера агентства, и нажмите «Подтвердить». Связь можно сменить в любой момент. Нужны действующие отметки возраста и согласия.",
  adult_status: "Документ 18+ видели лично. Сам документ не хранится.",
  publication_consent: "Человек согласился на публикацию анкеты.",
  video_presence:
    "Подтверждается этой кнопкой, звонок и видео через бота не обязательны. Действует 30 дней.",
  photo_uniqueness:
    "Проверяется автоматически по отпечаткам фото. Совпадения разбираются в «Одинаковые фото»; фото по внешним ссылкам не проверяются.",
};

const ROLES: ReadonlyArray<readonly [TrustRole, string]> = [
  ["agency", "Агентство"],
  ["owner", "Модель лично"],
  ["manager", "Менеджер агентства"],
];

const DOCS = [
  ["passport", "Паспорт"],
  ["foreign_passport", "Загранпаспорт"],
  ["id_card", "ID-карта"],
  ["driver_license", "Водительские права"],
] as const;
type Doc = (typeof DOCS)[number][0];

const dateFmt = (value: string | null) =>
  value
    ? new Date(value).toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

/** Measured by this device's own receive time, so a phone clock that runs
 *  ahead of the server can no longer hide the panel behind «Обновляем…». */
function isFresh(receivedAt: number, maxAgeMs: number): boolean {
  return receivedAt > 0 && Date.now() - receivedAt <= maxAgeMs;
}

export function TrustPassportAdminPanel({
  profileId,
  initData,
}: {
  profileId: string;
  initData: () => string;
}) {
  const qc = useQueryClient();
  const passport = useQuery({
    queryKey: ["admin-trust-passport", profileId],
    queryFn: () => adminTrustPassport({ data: { profileId, initData: initData() } }),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 15_000,
    retry: 1,
  });
  const quality = useQuery({
    queryKey: ["admin-profile-quality", profileId],
    queryFn: () => adminProfileQuality({ data: { profileId, initData: initData() } }),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const setCheck = useMutation({
    mutationFn: (v: { kind: TrustPassportCheckKind; on: boolean; doc?: Doc; role?: TrustRole }) =>
      adminSetTrustCheck({ data: { initData: initData(), profileId, ...v } }),
    onSuccess: async (result, v) => {
      if (!result.ok) {
        toast.error(
          result.reason === "evidence_missing"
            ? "Сначала подтвердите возраст 18+ и согласие на публикацию"
            : result.reason === "doc_required"
              ? "Выберите документ, по которому проверен возраст"
              : "Анкета не найдена",
        );
        return;
      }
      toast.success(
        v.kind === "photo_uniqueness" ? "Фото перепроверены" : v.on ? "Подтверждено" : "Отозвано",
      );
      void qc.invalidateQueries({ queryKey: ["trust-passport", profileId] });
      void qc.invalidateQueries({ queryKey: ["admin-compliance"] });
      void qc.invalidateQueries({ queryKey: ["admin-trust-queue"] });
      // Keep the buttons locked until the panel shows the saved state.
      await qc.invalidateQueries({ queryKey: ["admin-trust-passport", profileId] });
    },
    onError: () => toast.error("Не удалось сохранить"),
  });

  if (passport.isLoading) {
    return <div className="text-[11px] text-ivory/50">Паспорт доверия загружается…</div>;
  }
  if (passport.isError) {
    return <div className="text-[11px] text-rose-300">Паспорт доверия временно недоступен.</div>;
  }
  // Never act on a stale snapshot: an older read could hide a revocation.
  if (!passport.data || !isFresh(passport.dataUpdatedAt, 45_000)) {
    return <div className="text-[11px] text-ivory/50">Обновляем актуальный статус…</div>;
  }

  return (
    <div
      className="rounded-xl border border-line-strong bg-paper-2/50 p-3"
      aria-label="Паспорт доверия"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] text-ivory/55">Паспорт доверия</span>
        <span className="text-[11px] text-gold">{STATUS_LABEL[passport.data.status]}</span>
      </div>
      <ProfileQualityAdminSummary quality={quality} />
      <ul className="mt-2 divide-y divide-line">
        {passport.data.checks.map((check) => (
          <CheckRow
            key={check.kind}
            check={check}
            currentRole={passport.data.relationshipRole ?? null}
            busy={setCheck.isPending}
            onSet={(on, doc, role) => setCheck.mutate({ kind: check.kind, on, doc, role })}
          />
        ))}
      </ul>
      <p className="mt-2 text-[10px] leading-relaxed text-ivory/45">
        Только статусы, даты и безопасные причины. Документы и данные проверяющего не показываются.
      </p>
    </div>
  );
}

function ProfileQualityAdminSummary({
  quality,
}: {
  quality: UseQueryResult<AdminProfileQuality, Error>;
}) {
  if (quality.isLoading) {
    return <div className="mt-3 text-[10px] text-ivory/45">Качество анкеты загружается…</div>;
  }
  if (quality.isError || !quality.data) {
    return (
      <div className="mt-3 text-[10px] text-rose-300">Качество анкеты временно недоступно.</div>
    );
  }
  const freshnessLabel = {
    fresh: "свежая",
    due_soon: "скоро перепроверить",
    stale: "нужна перепроверка",
    unknown: "срок неизвестен",
  }[quality.data.freshnessState];
  const bandLabel = {
    strong: "сильная",
    good: "хорошая",
    needs_review: "нужна доработка",
    critical: "критичная",
  }[quality.data.band];
  return (
    <section
      className="mt-3 rounded-lg border border-gold/20 bg-gold/5 p-2.5"
      aria-label="Качество анкеты"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="text-ivory/70">Внутреннее качество</span>
        <span className="tabular-nums text-gold">
          {quality.data.score}/100 · {bandLabel}
        </span>
      </div>
      <div className="mt-1 text-[10px] text-ivory/50">
        Свежесть: {freshnessLabel}
        {quality.data.nextReviewAt
          ? ` · следующая проверка: ${new Date(quality.data.nextReviewAt).toLocaleDateString("ru-RU")}`
          : " · дата не определена"}
      </div>
      <ul className="mt-2 space-y-1.5">
        {quality.data.components.map((component) => (
          <li key={component.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 text-[10px]">
            <div className="min-w-0">
              <div className="text-ivory/65">
                {component.label} · {component.reason}
              </div>
              <div className="text-ivory/40">Действие: {component.action}</div>
            </div>
            <span className="tabular-nums text-ivory/55">
              {component.score}/{component.maxScore}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[10px] leading-relaxed text-ivory/40">
        Счёт — внутренняя объяснимая подсказка для очереди, не публичный рейтинг и не решение о
        публикации.
      </p>
    </section>
  );
}

function CheckRow({
  check,
  currentRole,
  busy,
  onSet,
}: {
  check: TrustPassportCheck;
  currentRole: TrustRole | null;
  busy: boolean;
  onSet: (on: boolean, doc?: Doc, role?: TrustRole) => void;
}) {
  const [doc, setDoc] = useState<Doc>("passport");
  const [pickedRole, setPickedRole] = useState<TrustRole | null>(null);
  const role = pickedRole ?? currentRole ?? "agency";
  const relationship = check.kind === "profile_relationship";
  const confirmed = check.status === "confirmed";
  const roleChange = relationship && confirmed && currentRole !== null && role !== currentRole;
  const checked = dateFmt(check.checkedAt);
  const expires = dateFmt(check.expiresAt);
  const auto = check.kind === "photo_uniqueness";
  return (
    <li className="py-2 text-[11px] text-ivory/65 space-y-1.5">
      <div className="flex justify-between gap-3">
        <span>
          {CHECK_LABEL[check.kind]}
          {relationship && confirmed && currentRole && (
            <span className="text-ivory/45">
              {" · "}
              {ROLES.find(([v]) => v === currentRole)?.[1]}
            </span>
          )}
        </span>
        <span className={STATUS_TONE[check.status]}>{CHECK_STATUS[check.status]}</span>
      </div>
      {(checked || expires) && (
        <div className="text-[10px] text-ivory/45">
          {[checked && `Проверено: ${checked}`, expires && `Действует до: ${expires}`]
            .filter(Boolean)
            .join(" · ")}
        </div>
      )}
      <p className="text-[10px] leading-relaxed text-ivory/40">{CONFIRM_HINT[check.kind]}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {auto ? (
          <button
            type="button"
            className="border border-ivory/20 px-2 py-1.5 text-[11px] text-ivory/70 disabled:opacity-50"
            disabled={busy}
            onClick={() => onSet(true)}
          >
            Перепроверить фото
          </button>
        ) : (
          <>
            {check.kind === "adult_status" && (
              <select
                value={doc}
                onChange={(e) => setDoc(e.target.value as Doc)}
                className="rounded-lg bg-paper-2 border border-line-strong px-2 py-1.5 text-[11px] text-ink"
                aria-label="Документ, по которому проверен возраст"
              >
                {DOCS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            )}
            {relationship && (
              <select
                value={role}
                onChange={(e) => setPickedRole(e.target.value as TrustRole)}
                className="rounded-lg bg-paper-2 border border-line-strong px-2 py-1.5 text-[11px] text-ink"
                aria-label="Чья это анкета"
              >
                {ROLES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="border border-emerald-400/40 px-2 py-1.5 text-[11px] text-emerald-300 disabled:opacity-50"
              disabled={busy}
              onClick={() =>
                onSet(
                  true,
                  check.kind === "adult_status" ? doc : undefined,
                  relationship ? role : undefined,
                )
              }
            >
              {roleChange ? "Сменить связь" : confirmed ? "Продлить" : "Подтвердить"}
            </button>
            {(confirmed || check.status === "expired" || check.status === "pending") && (
              <button
                type="button"
                className="border border-rose-400/40 px-2 py-1.5 text-[11px] text-rose-300 disabled:opacity-50"
                disabled={busy}
                onClick={() => onSet(false)}
              >
                Отозвать
              </button>
            )}
          </>
        )}
      </div>
    </li>
  );
}
