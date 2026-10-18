import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardList, RefreshCw, TriangleAlert } from "lucide-react";
import { adminImportJobs } from "@/lib/import-queue.server";
import { getInitData } from "@/lib/telegram";
import type { ImportJobStatus } from "@/server/import-queue";
import { Badge, CARD, Empty, INPUT, Section } from "./ui";

const STATUS_OPTIONS: Array<{ value: "all" | ImportJobStatus; label: string }> = [
  { value: "all", label: "Все состояния" },
  { value: "preview", label: "Предпросмотр" },
  { value: "draft", label: "Черновик" },
  { value: "published", label: "Опубликовано" },
  { value: "failed", label: "Ошибка" },
  { value: "cancelled", label: "Отменено" },
];

const STATUS_LABEL: Record<ImportJobStatus, string> = {
  preview: "Предпросмотр",
  draft: "Черновик",
  published: "Опубликовано",
  cancelled: "Отменено",
  failed: "Ошибка",
};

const STATUS_TONE: Record<ImportJobStatus, "muted" | "brand" | "ok" | "warn"> = {
  preview: "brand",
  draft: "warn",
  published: "ok",
  cancelled: "muted",
  failed: "warn",
};

export function ImportQueuePanel() {
  const [status, setStatus] = useState<"all" | ImportJobStatus>("all");
  const query = useQuery({
    queryKey: ["admin-import-jobs", status],
    queryFn: () =>
      adminImportJobs({
        data: { initData: getInitData(), ...(status === "all" ? {} : { status }), limit: 100 },
      }),
    staleTime: 10_000,
  });

  if (query.isLoading) return <p className="text-sm text-ink-muted">Загружаем очередь импорта…</p>;
  if (query.isError) {
    return (
      <div className={`${CARD} p-5`} role="alert">
        <p className="text-sm text-ink-2">Очередь импорта временно недоступна.</p>
        <button type="button" onClick={() => void query.refetch()} className="btn-secondary mt-3">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Повторить
        </button>
      </div>
    );
  }

  const jobs = query.data ?? [];
  return (
    <div className="space-y-4">
      <Section
        title="Очередь импорта анкет"
        hint="Каждый предпросмотр из Telegram получает durable-запись. После перезапуска вы не теряете состояние, предупреждения и источник; публикация по-прежнему требует подтверждения в боте."
        actions={
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw
              className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Обновить
          </button>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <label className="min-w-48 text-xs text-ink-muted">
            Состояние
            <select
              className={`${INPUT} mt-1`}
              value={status}
              onChange={(event) => setStatus(event.target.value as typeof status)}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-ink-muted">Показано записей: {jobs.length}</p>
        </div>
      </Section>

      {!jobs.length ? (
        <Empty>В выбранном состоянии импортов пока нет.</Empty>
      ) : (
        <Section
          title={`Последние импорты · ${jobs.length}`}
          hint="Сырые тексты и контакты не показываются в этом списке."
        >
          <ul className="divide-y divide-line">
            {jobs.map((job) => (
              <li key={job.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <ClipboardList
                      className="mt-0.5 h-4 w-4 shrink-0 text-brand"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-ink">{job.name || "Без имени"}</span>
                        <Badge tone={STATUS_TONE[job.status]}>{STATUS_LABEL[job.status]}</Badge>
                        {job.skippedMedia > 0 && (
                          <Badge tone="warn">
                            <TriangleAlert className="h-3 w-3" aria-hidden="true" />
                            Пропущено файлов: {job.skippedMedia}
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-ink-muted">
                        {job.citySlug || "город не определён"} ·{" "}
                        {job.sourceLabel || "источник не указан"}
                      </p>
                      <p className="mt-1 break-all font-mono text-[0.6875rem] text-ink-muted/80">
                        {job.id}
                      </p>
                    </div>
                  </div>
                  <time className="shrink-0 text-xs text-ink-muted" dateTime={job.updatedAt}>
                    {new Date(job.updatedAt).toLocaleString()}
                  </time>
                </div>
                {(job.missing.length > 0 || job.warnings.length > 0 || job.error) && (
                  <div className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/5 px-3 py-2 text-xs text-ink-muted">
                    {job.missing.length > 0 && <p>Не распознано: {job.missing.join(", ")}</p>}
                    {job.warnings.length > 0 && <p>Предупреждения: {job.warnings.join("; ")}</p>}
                    {job.error && <p className="text-red-300">Ошибка: {job.error}</p>}
                  </div>
                )}
                <p className="mt-2 text-xs text-ink-muted">
                  {job.status === "preview" || job.status === "failed"
                    ? "Откройте карточку в Telegram-боте или перешлите исходный пост повторно для повторной проверки."
                    : job.status === "cancelled"
                      ? "Импорт отменён оператором; запись сохранена для аудита."
                      : job.profileId
                        ? `Профиль: ${job.profileId}`
                        : "Состояние сохранено."}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
