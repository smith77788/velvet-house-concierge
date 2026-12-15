import { useState } from "react";
import { ProfileName, useAdminLinks } from "./admin-links";
import { errorText, errorTextOr } from "@/lib/error-text";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import {
  adminBulkConfirmCompliance,
  adminCompliance,
  adminPhotoMatchOk,
  adminPhotoMatches,
  adminPhotoSubmissions,
  adminReviewPhotoSubmission,
  adminSetAgeCheck,
  adminSetConsent,
  adminVideoChecks,
} from "@/lib/trust-tools.server";
import {
  adminDuplicateCandidates,
  adminDuplicateDecisionHistory,
  adminRecordDuplicateDecision,
  type AdminDuplicateCandidate,
  type AdminDuplicateDecisionRecord,
} from "@/lib/duplicate-intelligence.server";
import {
  adminMergeProfiles,
  adminProfileMergeHistory,
  adminUndoProfileMerge,
  type AdminProfileMergeRecord,
} from "@/lib/profile-merge.server";
import { Badge, Empty, INPUT, Section } from "./ui";
import { TrustPassportAdminPanel } from "./TrustPassportAdminPanel";

// Trust tools for managers: the same photo in two profiles, photos models sent
// from their cabinet, video checks waiting for a decision, and who confirmed
// each person's age and consent.

const DOCS = [
  ["passport", "Паспорт"],
  ["foreign_passport", "Загранпаспорт"],
  ["id_card", "ID-карта"],
  ["driver_license", "Водительские права"],
] as const;

const dateFmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) : "";

const current = (checkedAt: string | null, expiresAt: string | null, revokedAt: string | null) =>
  !!checkedAt && !revokedAt && !!expiresAt && Date.parse(expiresAt) > Date.now();

const thumb = (url: string) => `${url}${url.includes("?") ? "&" : "?"}w=240`;

export function TrustToolsPanel({ initData }: { initData: () => string }) {
  return (
    <div className="space-y-4">
      <DuplicateCandidates initData={initData} />
      <DuplicateDecisionHistory initData={initData} />
      <ProfileMergeHistory initData={initData} />
      <PhotoMatches initData={initData} />
      <PhotoSubmissions initData={initData} />
      <VideoChecks initData={initData} />
      <Compliance initData={initData} />
    </div>
  );
}

function ProfileMergeHistory({ initData }: { initData: () => string }) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-profile-merge-history"],
    queryFn: () => adminProfileMergeHistory({ data: { initData: initData(), limit: 50 } }),
    enabled: open,
    staleTime: 30_000,
  });
  const undo = useMutation({
    mutationFn: (merge: AdminProfileMergeRecord) =>
      adminUndoProfileMerge({
        data: { initData: initData(), mergeId: merge.id, reason: "owner-requested merge rollback" },
      }),
    onSuccess: () => {
      toast.success("Объединение отменено, исходные анкеты восстановлены");
      void qc.invalidateQueries({ queryKey: ["admin-profile-merge-history"] });
      void qc.invalidateQueries({ queryKey: ["admin-duplicate-candidates"] });
    },
    onError: (error) => toast.error(errorText(error, "Не удалось отменить объединение")),
  });
  const merges = q.data?.merges ?? [];
  return (
    <Section
      title="История объединений"
      hint="Каждое объединение обратимо 24 часа, если основная анкета не менялась после операции. Исходная запись не удаляется."
      actions={
        <button
          type="button"
          className="btn-secondary btn-compact"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Скрыть историю" : "Показать историю"}
        </button>
      }
    >
      {!open ? (
        <p className="text-sm text-ink-muted">История загружается только по запросу оператора.</p>
      ) : q.isLoading ? (
        <p className="text-sm text-ink-muted">Загружаем историю…</p>
      ) : q.isError ? (
        <Empty>История объединений временно недоступна.</Empty>
      ) : !merges.length ? (
        <Empty>Объединений ещё нет.</Empty>
      ) : (
        <ul className="space-y-2">
          {merges.map((merge) => (
            <li key={merge.id} className="rounded-xl border border-line p-3 text-[12px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge tone={merge.undoneAt ? "muted" : "warn"}>
                  {merge.undoneAt ? "отменено" : "выполнено"}
                </Badge>
                <span className="text-ink-muted">
                  {new Date(merge.mergedAt).toLocaleString("ru-RU")}
                </span>
              </div>
              <p className="mt-2 text-ink-2">
                Основная: <span className="font-mono text-[11px]">{merge.survivorId}</span>
              </p>
              <p className="mt-1 text-ink-muted">
                Скрытая исходная: <span className="font-mono text-[11px]">{merge.sourceId}</span> ·{" "}
                {merge.actor}
              </p>
              {merge.undoable && (
                <button
                  type="button"
                  className="btn-secondary btn-compact mt-2"
                  disabled={undo.isPending}
                  onClick={() => undo.mutate(merge)}
                >
                  Отменить объединение
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

const duplicateFieldLabels: Record<string, string> = {
  name: "Имя",
  age: "Возраст",
  city: "Города",
  languages: "Языки",
  interests: "Интересы",
  short_intro: "Короткое описание",
  bio: "Описание",
  photos: "Фото",
};

function DuplicateCandidates({ initData }: { initData: () => string }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-duplicate-candidates"],
    queryFn: () => adminDuplicateCandidates({ data: { initData: initData() } }),
    staleTime: 30_000,
  });
  const decide = useMutation({
    mutationFn: (value: {
      candidate: AdminDuplicateCandidate;
      decision: "merge" | "keep" | "reject";
    }) =>
      adminRecordDuplicateDecision({
        data: {
          initData: initData(),
          leftId: value.candidate.left.id,
          rightId: value.candidate.right.id,
          decision: value.decision,
          idempotencyKey: crypto.randomUUID(),
          confirmedByHuman: true,
        },
      }),
    onSuccess: (result) => {
      toast.success(
        result.decision === "merge"
          ? "Дубль зафиксирован для ручной обработки. Данные не объединены."
          : result.decision === "reject"
            ? "Кандидат отклонён и сохранён в аудите."
            : "Пара оставлена как две отдельные анкеты.",
      );
      void qc.invalidateQueries({ queryKey: ["admin-duplicate-candidates"] });
    },
    onError: (e: unknown) => toast.error(errorTextOr(e, "Не удалось сохранить решение")),
  });
  const merge = useMutation({
    mutationFn: (value: { survivorId: string; sourceId: string }) =>
      adminMergeProfiles({
        data: {
          initData: initData(),
          survivorId: value.survivorId,
          sourceId: value.sourceId,
          idempotencyKey: crypto.randomUUID(),
          reason: "owner-confirmed duplicate merge",
        },
      }),
    onSuccess: (result) => {
      toast.success(
        result.replayed ? "Объединение уже было выполнено" : "Анкеты объединены безопасно",
      );
      void qc.invalidateQueries({ queryKey: ["admin-duplicate-candidates"] });
      void qc.invalidateQueries({ queryKey: ["admin-duplicate-decision-history"] });
    },
    onError: (error) => toast.error(errorText(error, "Не удалось объединить анкеты")),
  });
  const items = q.data?.candidates ?? [];
  return (
    <Section
      title="Похожие анкеты"
      hint="Система сравнивает нормализованные поля и отпечатки фото. Объединение запускается только после выбора основной анкеты; исходная сохраняется как draft/private, а действие можно отменить в течение 24 часов."
      actions={
        <span className="text-[12px] text-ink-muted">
          {q.isFetching ? "Обновляем…" : items.length ? `${items.length} требуют решения` : "чисто"}
        </span>
      }
    >
      {q.isLoading ? (
        <p className="text-sm text-ink-muted">Сканируем каталог…</p>
      ) : q.isError ? (
        <Empty>Очередь дублей временно недоступна. Анкеты остаются без изменений.</Empty>
      ) : !items.length ? (
        <Empty>Похожих пар не найдено.</Empty>
      ) : (
        <ul className="space-y-3">
          {items.map((candidate) => (
            <DuplicateCandidateCard
              key={candidate.reviewKey}
              candidate={candidate}
              pending={decide.isPending || merge.isPending}
              onDecision={(value) => decide.mutate({ candidate, decision: value })}
              onMerge={(survivorId, sourceId) => merge.mutate({ survivorId, sourceId })}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

function DuplicateDecisionHistory({ initData }: { initData: () => string }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["admin-duplicate-decision-history"],
    queryFn: () => adminDuplicateDecisionHistory({ data: { initData: initData() } }),
    enabled: open,
    staleTime: 30_000,
  });
  const decisions = q.data?.decisions ?? [];
  return (
    <Section
      title="История решений по дублям"
      hint="Аудит показывает, кто и когда принял решение. Запись «дубль» не объединяет и не удаляет анкеты автоматически."
      actions={
        <button
          type="button"
          className="btn-secondary btn-compact"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Скрыть историю" : "Показать историю"}
        </button>
      }
    >
      {!open ? (
        <p className="text-sm text-ink-muted">История загружается только по запросу оператора.</p>
      ) : q.isLoading ? (
        <p className="text-sm text-ink-muted">Загружаем аудит…</p>
      ) : q.isError ? (
        <Empty>История временно недоступна. Активные анкеты не изменены.</Empty>
      ) : !decisions.length ? (
        <Empty>Решений ещё нет.</Empty>
      ) : (
        <ul className="space-y-2">
          {decisions.map((item) => (
            <DuplicateDecisionRow key={`${item.reviewKey}:${item.idempotencyKey}`} item={item} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function DuplicateDecisionRow({ item }: { item: AdminDuplicateDecisionRecord }) {
  const label =
    item.decision === "merge"
      ? "дубль · ручная обработка"
      : item.decision === "reject"
        ? "кандидат отклонён"
        : "оставлены отдельно";
  const tone = item.decision === "merge" ? "warn" : item.decision === "reject" ? "muted" : "ok";
  return (
    <li className="rounded-xl border border-line p-3 text-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge tone={tone}>{label}</Badge>
        <span className="text-ink-muted">{new Date(item.createdAt).toLocaleString("ru-RU")}</span>
      </div>
      <p className="mt-2 text-ink-2">
        Пара <span className="font-mono text-[11px]">{item.candidateIds.join(" ↔ ")}</span>
      </p>
      <p className="mt-1 text-ink-muted">
        Оператор: {item.actor}
        {item.score == null ? "" : ` · сигнал ${Math.round(item.score * 100)}%`}
        {" · исполнено: нет"}
      </p>
    </li>
  );
}

function DuplicateCandidateCard({
  candidate,
  pending,
  onDecision,
  onMerge,
}: {
  candidate: AdminDuplicateCandidate;
  pending: boolean;
  onDecision: (decision: "merge" | "keep" | "reject") => void;
  onMerge: (survivorId: string, sourceId: string) => void;
}) {
  const score = Math.round(candidate.score * 100);
  const topDiffs = [...candidate.fieldDiffs]
    .filter((diff) => diff.similarity > 0)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 3);
  const confirm = (decision: "merge" | "keep" | "reject") => {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        decision === "merge"
          ? "Зафиксировать подозрение на дубль? Анкеты не будут автоматически объединены или удалены."
          : decision === "reject"
            ? "Отклонить этот кандидат как недостаточно надёжный? Запись останется в аудите."
            : "Оставить анкеты отдельными и убрать эту пару из активной очереди?",
      )
    ) {
      return;
    }
    onDecision(decision);
  };
  const photoSimilarity = candidate.photo?.similarity ?? 0;
  return (
    <li className="rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-medium text-ink">{candidate.left.name}</span>
          <span className="text-ink-muted">↔</span>
          <span className="font-medium text-ink">{candidate.right.name}</span>
        </div>
        <Badge tone={candidate.contactsMatch || photoSimilarity >= 0.9 ? "warn" : "muted"}>
          {candidate.contactsMatch
            ? "совпали контакты"
            : photoSimilarity >= 0.9
              ? "совпадают фото"
              : `сигнал ${score}%`}
        </Badge>
      </div>
      <p className="mt-1 text-[12px] text-ink-muted">
        {candidate.left.city} · {candidate.right.city}
        {candidate.photo ? ` · фото ${Math.round(candidate.photo.similarity * 100)}%` : ""}
      </p>
      {candidate.reasons.length > 0 && (
        <p className="mt-2 text-[12px] text-ink-2">{candidate.reasons.join(" · ")}</p>
      )}
      <details className="mt-2 text-[12px] text-ink-muted">
        <summary className="cursor-pointer text-gold">Показать объяснение</summary>
        <ul className="mt-2 space-y-1">
          {topDiffs.map((diff) => (
            <li key={diff.field}>
              <span className="text-ink-2">{duplicateFieldLabels[diff.field] ?? diff.field}:</span>{" "}
              {diff.left || "—"} / {diff.right || "—"} · {Math.round(diff.similarity * 100)}%
            </li>
          ))}
        </ul>
      </details>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-secondary btn-compact"
          disabled={pending}
          onClick={() => confirm("keep")}
        >
          Это не дубль
        </button>
        <button
          type="button"
          className="btn-secondary btn-compact"
          disabled={pending}
          onClick={() => confirm("reject")}
        >
          Отклонить кандидат
        </button>
        <button
          type="button"
          className="btn-primary btn-compact"
          disabled={pending}
          onClick={() => confirm("merge")}
        >
          Зафиксировать дубль
        </button>
      </div>
      <div className="mt-2 rounded-lg border border-amber-400/20 bg-amber-400/5 p-2 text-[11px] text-ink-muted">
        <p>Безопасное объединение: выберите анкету, которая останется основной.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary btn-compact"
            disabled={pending}
            onClick={() => {
              if (window.confirm(`Оставить основной анкету «${candidate.left.name}»?`))
                onMerge(candidate.left.id, candidate.right.id);
            }}
          >
            Оставить {candidate.left.name}
          </button>
          <button
            type="button"
            className="btn-secondary btn-compact"
            disabled={pending}
            onClick={() => {
              if (window.confirm(`Оставить основной анкету «${candidate.right.name}»?`))
                onMerge(candidate.right.id, candidate.left.id);
            }}
          >
            Оставить {candidate.right.name}
          </button>
        </div>
      </div>
    </li>
  );
}

function PhotoMatches({ initData }: { initData: () => string }) {
  const { openProfile } = useAdminLinks();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-photo-matches"],
    queryFn: () => adminPhotoMatches({ data: { initData: initData() } }),
    staleTime: 60_000,
  });
  const ok = useMutation({
    mutationFn: (key: string) => adminPhotoMatchOk({ data: { initData: initData(), key } }),
    onSuccess: () => {
      toast.success("Пара отмечена как нормальная");
      void qc.invalidateQueries({ queryKey: ["admin-photo-matches"] });
    },
    onError: (e: unknown) => toast.error(errorTextOr(e, "Не удалось сохранить")),
  });
  const items = q.data?.matches ?? [];
  return (
    <Section
      title="Совпадения фото"
      hint="Одно и то же фото в разных анкетах: признак чужих снимков или двойной анкеты. Отпечатки считаются для каждого нового фото в фоне, несколько минут после загрузки."
    >
      {q.isLoading ? (
        <p className="text-sm text-ink-muted">Загрузка…</p>
      ) : !items.length ? (
        <Empty>Совпадений нет: фото во всех анкетах уникальны.</Empty>
      ) : (
        <ul className="space-y-3">
          {items.map((m) => (
            <li key={m.key} className="rounded-xl border border-line p-3">
              <div className="grid grid-cols-2 gap-3">
                {[m.a, m.b].map((p) => (
                  <a
                    key={p.photoId}
                    href={`/admin?tab=profiles&profile=${p.profileId}`}
                    onClick={(e) => {
                      // Within the admin: open the editor without reloading the app.
                      if (!openProfile) return;
                      e.preventDefault();
                      openProfile(p.profileId);
                    }}
                    className="block min-w-0"
                  >
                    <img
                      src={thumb(p.url)}
                      alt=""
                      loading="lazy"
                      className="aspect-[3/4] w-full rounded-lg object-cover"
                    />
                    <span className="mt-1 block truncate text-[13px] text-ink">
                      {p.profileName}
                    </span>
                  </a>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <Badge tone={m.distance === 0 ? "warn" : "muted"}>
                  {m.distance === 0 ? "Одно и то же фото" : `Отличие ${m.distance} из 64`}
                </Badge>
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  disabled={ok.isPending}
                  onClick={() => ok.mutate(m.key)}
                >
                  Это нормально (одна модель)
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function PhotoSubmissions({ initData }: { initData: () => string }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-photo-submissions"],
    queryFn: () => adminPhotoSubmissions({ data: { initData: initData() } }),
    staleTime: 30_000,
  });
  const review = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) =>
      adminReviewPhotoSubmission({ data: { initData: initData(), ...v } }),
    onSuccess: (r, v) => {
      if (!r.ok) toast.error("Уже решено другим менеджером");
      else toast.success(v.approve ? "Фото добавлено в анкету" : "Фото отклонено");
      void qc.invalidateQueries({ queryKey: ["admin-photo-submissions"] });
      void qc.invalidateQueries({ queryKey: ["admin-photo-matches"] });
    },
    onError: (e: unknown) => toast.error(errorTextOr(e, "Не удалось сохранить решение")),
  });
  const items = q.data?.items ?? [];
  return (
    <Section
      title="Фото от моделей"
      hint="Новые фото, которые модели прислали из своего кабинета. Одобренное фото встаёт в конец галереи и не сбрасывает проверку анкеты."
    >
      {q.isLoading ? (
        <p className="text-sm text-ink-muted">Загрузка…</p>
      ) : !items.length ? (
        <Empty>Новых фото нет.</Empty>
      ) : (
        <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {items.map((i) => (
            <li key={i.id} className="rounded-xl border border-line p-2">
              <img
                src={thumb(i.url)}
                alt=""
                loading="lazy"
                className="aspect-[3/4] w-full rounded-lg object-cover"
              />
              <ProfileName
                id={i.profileId}
                name={i.profileName}
                className="mt-1 block max-w-full truncate text-[13px] text-ink"
              />
              <p className="text-[11px] text-ink-muted">{dateFmt(i.createdAt)}</p>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  className="btn-primary btn-compact"
                  disabled={review.isPending}
                  onClick={() => review.mutate({ id: i.id, approve: true })}
                >
                  Добавить
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  disabled={review.isPending}
                  onClick={() => review.mutate({ id: i.id, approve: false })}
                >
                  Отклонить
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function VideoChecks({ initData }: { initData: () => string }) {
  const q = useQuery({
    queryKey: ["admin-video-checks"],
    queryFn: () => adminVideoChecks({ data: { initData: initData() } }),
    staleTime: 30_000,
  });
  const items = q.data?.checks ?? [];
  return (
    <Section
      title="Видеопроверки"
      hint="Модель пишет боту /videocheck, получает код и присылает кружок или видео с ним. Видео приходит вам в бот с кнопками «Подтвердить» и «Отклонить»: на сайте Telegram-файлы не показываются."
    >
      {!items.length ? (
        <Empty>Ожидающих решения нет.</Empty>
      ) : (
        <ul className="space-y-2">
          {items.map((c) => (
            <li
              key={c.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2"
            >
              <ProfileName
                id={c.profileId}
                name={c.profileName}
                className="min-w-0 truncate text-[14px] text-ink"
              />
              <span className="shrink-0 text-[12px] text-ink-muted">
                код {c.code} · {dateFmt(c.submittedAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Compliance({ initData }: { initData: () => string }) {
  const qc = useQueryClient();
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [openPassport, setOpenPassport] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [bulkDoc, setBulkDoc] = useState<(typeof DOCS)[number][0]>("passport");
  const q = useQuery({
    queryKey: ["admin-compliance"],
    queryFn: () => adminCompliance({ data: { initData: initData() } }),
    staleTime: 30_000,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["admin-compliance"] });
  const age = useMutation({
    mutationFn: (v: { profileId: string; doc: (typeof DOCS)[number][0] | null }) =>
      adminSetAgeCheck({ data: { initData: initData(), ...v } }),
    onSuccess: refresh,
    onError: (e: unknown) => toast.error(errorTextOr(e, "Не удалось сохранить")),
  });
  const consent = useMutation({
    mutationFn: (v: { profileId: string; on: boolean }) =>
      adminSetConsent({ data: { initData: initData(), ...v } }),
    onSuccess: refresh,
    onError: (e: unknown) => toast.error(errorTextOr(e, "Не удалось сохранить")),
  });
  const bulk = useMutation({
    mutationFn: (v: { profileIds: string[]; doc: (typeof DOCS)[number][0] }) =>
      adminBulkConfirmCompliance({ data: { initData: initData(), ...v } }),
    onSuccess: (res) => {
      toast.success(`Отмечено анкет: ${res.updated}`);
      setPicked(new Set());
      refresh();
    },
    onError: (e: unknown) => toast.error(errorTextOr(e, "Не удалось сохранить")),
  });
  // A profile needs the marks while it is on the site or held back by the
  // 18+/consent gate (it returns to the site once both marks are set).
  const needsMarks = (r: NonNullable<typeof q.data>["rows"][number]) =>
    (r.status === "published" || r.onHold) &&
    (!current(r.ageCheckedAt, r.ageExpiresAt, r.ageRevokedAt) ||
      !current(r.consentAt, r.consentExpiresAt, r.consentRevokedAt));
  const rows = (q.data?.rows ?? []).filter((r) => !onlyMissing || needsMarks(r));
  const missing = (q.data?.rows ?? []).filter(needsMarks).length;
  const shownIds = rows.map((r) => r.profileId);
  const pickedShown = shownIds.filter((id) => picked.has(id));
  const allPicked = shownIds.length > 0 && pickedShown.length === shownIds.length;
  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return (
    <Section
      title="Возраст и согласие"
      hint="Отметьте, что видели документ (18+) и согласие человека на публикацию. Сам документ не загружается и не хранится: только кто проверил, когда и какой документ. Гости видят лишь «Возраст 18+ подтверждён». Можно отметить сразу несколько анкет."
      actions={
        <label className="flex items-center gap-2 text-[13px] text-ink-2">
          <input
            type="checkbox"
            checked={onlyMissing}
            onChange={(e) => setOnlyMissing(e.target.checked)}
          />
          Только без отметок ({missing})
        </label>
      }
    >
      {rows.length > 0 && (
        <div className="mb-3 space-y-2 rounded-xl border border-line p-3">
          <label className="flex min-h-11 items-center gap-2 text-[14px] text-ink">
            <input
              type="checkbox"
              checked={allPicked}
              onChange={(e) =>
                setPicked((prev) => {
                  const next = new Set(prev);
                  for (const id of shownIds) {
                    if (e.target.checked) next.add(id);
                    else next.delete(id);
                  }
                  return next;
                })
              }
            />
            Выбрать все показанные ({shownIds.length})
          </label>
          {pickedShown.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <select
                className={INPUT}
                value={bulkDoc}
                aria-label="Документ, по которому проверен возраст"
                onChange={(e) => setBulkDoc(e.target.value as (typeof DOCS)[number][0])}
              >
                {DOCS.map(([v, l]) => (
                  <option key={v} value={v}>
                    18+ по документу: {l}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn-primary"
                disabled={bulk.isPending}
                onClick={() => bulk.mutate({ profileIds: pickedShown, doc: bulkDoc })}
              >
                {bulk.isPending
                  ? "Сохраняю…"
                  : `Подтвердить 18+ и согласие у выбранных (${pickedShown.length})`}
              </button>
            </div>
          )}
        </div>
      )}
      {q.isLoading ? (
        <p className="text-sm text-ink-muted">Загрузка…</p>
      ) : !rows.length ? (
        <Empty>{onlyMissing ? "У всех анкет на сайте есть отметки." : "Анкет нет."}</Empty>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.profileId} className="rounded-xl border border-line p-3 space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <label className="flex min-w-0 items-baseline gap-2">
                  <input
                    type="checkbox"
                    className="shrink-0 self-center"
                    checked={picked.has(r.profileId)}
                    aria-label={`Выбрать: ${r.name}`}
                    onChange={(e) => toggle(r.profileId, e.target.checked)}
                  />
                  <ProfileName
                    id={r.profileId}
                    name={r.name}
                    className="min-w-0 truncate font-serif text-[1.0625rem] text-ink"
                  />
                </label>
                <span className="shrink-0 text-[11px] text-ink-muted">
                  {r.status === "published"
                    ? "опубликована"
                    : r.onHold
                      ? "скрыта до отметок"
                      : r.status}
                  {r.lastVideoAt ? ` · видео ${dateFmt(r.lastVideoAt)}` : ""}
                </span>
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <div>
                  <select
                    className={INPUT}
                    value={r.ageDoc ?? ""}
                    disabled={age.isPending}
                    aria-label="Возраст подтверждён по документу"
                    onChange={(e) =>
                      age.mutate({
                        profileId: r.profileId,
                        doc: (e.target.value || null) as (typeof DOCS)[number][0] | null,
                      })
                    }
                  >
                    <option value="">Возраст не подтверждён</option>
                    {DOCS.map(([v, l]) => (
                      <option key={v} value={v}>
                        18+ по документу: {l}
                      </option>
                    ))}
                  </select>
                  {r.ageCheckedAt && (
                    <p className="mt-1 text-[11px] text-ink-muted">
                      {r.ageCheckedBy} · {dateFmt(r.ageCheckedAt)} · до {dateFmt(r.ageExpiresAt)}
                      {r.ageRevokedAt ? " · отозвано" : ""}
                    </p>
                  )}
                </div>
                <div>
                  <label className="flex min-h-11 items-center gap-2 rounded-xl border border-line-strong px-3 text-[14px] text-ink">
                    <input
                      type="checkbox"
                      checked={!!r.consentAt}
                      disabled={consent.isPending}
                      onChange={(e) =>
                        consent.mutate({ profileId: r.profileId, on: e.target.checked })
                      }
                    />
                    Согласие на публикацию получено
                  </label>
                  {r.consentAt && (
                    <p className="mt-1 text-[11px] text-ink-muted">
                      {r.consentBy} · {dateFmt(r.consentAt)} · до {dateFmt(r.consentExpiresAt)}
                      {r.consentRevokedAt ? " · отозвано" : ""}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="text-[12px] text-gold"
                onClick={() => setOpenPassport(openPassport === r.profileId ? null : r.profileId)}
              >
                {openPassport === r.profileId
                  ? "Скрыть паспорт доверия"
                  : "Паспорт доверия: связь, видео, фото"}
              </button>
              {openPassport === r.profileId && (
                <TrustPassportAdminPanel profileId={r.profileId} initData={initData} />
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
