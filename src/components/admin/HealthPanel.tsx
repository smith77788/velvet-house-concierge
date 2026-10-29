import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, CircleHelp, RefreshCw, XCircle } from "lucide-react";
import {
  adminHealthPanel,
  type HealthCheck,
  type HealthPanelSnapshot,
} from "@/lib/health-panel.server";
import { Badge, Section } from "./ui";

const severityLabel = {
  ok: "В ПОРЯДКЕ",
  info: "СВЕДЕНИЯ",
  warning: "ВНИМАНИЕ",
  critical: "КРИТИЧНО",
} as const;

function severityTone(severity: HealthCheck["severity"]): "muted" | "brand" | "ok" | "warn" {
  if (severity === "ok") return "ok";
  if (severity === "warning" || severity === "critical") return "warn";
  return severity === "info" ? "brand" : "muted";
}

function SeverityIcon({ severity }: { severity: HealthCheck["severity"] }) {
  if (severity === "ok")
    return <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />;
  if (severity === "critical")
    return <XCircle className="h-4 w-4 text-red-300" aria-hidden="true" />;
  if (severity === "warning")
    return <AlertTriangle className="h-4 w-4 text-amber-300" aria-hidden="true" />;
  return <CircleHelp className="h-4 w-4 text-brand-2" aria-hidden="true" />;
}

function ageLabel(ageMs: number): string {
  if (ageMs < 1_000) return "только что";
  if (ageMs < 60_000) return `${Math.round(ageMs / 1_000)} с назад`;
  if (ageMs < 3_600_000) return `${Math.round(ageMs / 60_000)} мин назад`;
  return `${Math.round(ageMs / 3_600_000)} ч назад`;
}

function CheckCard({ item }: { item: HealthCheck }) {
  return (
    <article className="rounded-xl border border-line bg-paper-2 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <SeverityIcon severity={item.severity} />
          <h3 className="truncate text-sm font-medium text-ink">{item.label}</h3>
        </div>
        <Badge tone={severityTone(item.severity)}>{severityLabel[item.severity]}</Badge>
      </div>
      <p className="mt-2 text-[0.8125rem] leading-relaxed text-ink-2">{item.summary}</p>
      <div className="mt-2 flex flex-wrap gap-1.5 text-[0.6875rem] text-ink-muted">
        {item.timeoutMs > 0 && (
          <>
            <span>лимит проверки {item.timeoutMs} мс</span>
            <span aria-hidden="true">·</span>
          </>
        )}
        <span>{ageLabel(item.ageMs)}</span>
        {item.stale && <Badge tone="warn">устарело</Badge>}
        {item.timedOut && <Badge tone="warn">не ответило</Badge>}
      </div>
      {(item.severity !== "ok" || item.stale || item.timedOut) && (
        <p className="mt-2 border-t border-line pt-2 text-[0.75rem] leading-relaxed text-ink-muted">
          Действие: {item.remediation}
        </p>
      )}
    </article>
  );
}

function SnapshotView({ snapshot }: { snapshot: HealthPanelSnapshot }) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[0.6875rem] uppercase tracking-[0.16em] text-ink-muted">
              Состояние системы
            </p>
            <p className="mt-1 text-lg font-medium text-ink">
              {snapshot.summary.status === "healthy"
                ? "Система готова к работе"
                : snapshot.summary.status === "degraded"
                  ? "Есть операционные предупреждения"
                  : "Нужна немедленная проверка"}
            </p>
          </div>
          <Badge tone={snapshot.summary.severity === "ok" ? "ok" : "warn"}>
            {severityLabel[snapshot.summary.severity]}
          </Badge>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 text-[0.75rem] text-ink-muted sm:grid-cols-4">
          <span>
            Здоровы: {snapshot.summary.healthy}/{snapshot.summary.total}
          </span>
          <span>Предупреждений: {snapshot.summary.warnings}</span>
          <span>Критичных: {snapshot.summary.critical}</span>
          <span>
            Устарело / не ответило: {snapshot.summary.stale}/{snapshot.summary.timedOut}
          </span>
        </div>
        <p className="mt-3 text-[0.8125rem] leading-relaxed text-ink-2">
          {snapshot.summary.nextAction}
        </p>
        <p className="mt-2 text-[0.6875rem] text-ink-muted">
          Версия: {snapshot.release.commitSha?.slice(0, 12) ?? "коммит неизвестен"} · источник:{" "}
          {snapshot.release.source}
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {snapshot.checks.map((item) => (
          <CheckCard key={item.key} item={item} />
        ))}
      </div>
    </div>
  );
}

export function HealthPanel({ initData }: { initData: () => string }) {
  const query = useQuery({
    queryKey: ["admin-health-panel"],
    queryFn: () => adminHealthPanel({ data: { initData: initData() } }),
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: false,
  });

  return (
    <Section
      title="Здоровье системы"
      hint="Только просмотр, без личных данных: база, бот, очереди, уведомления, фоновые задачи, версия и аналитика. Обновляется каждые 30 секунд."
      actions={
        <button
          type="button"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line-strong px-3 text-sm text-ink-2 transition-colors hover:border-brand hover:text-ink disabled:opacity-50"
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
      {query.isLoading ? (
        <p className="text-sm text-ink-muted" role="status">
          Проверяю систему…
        </p>
      ) : query.isError ? (
        <p className="text-sm text-red-300" role="alert">
          Не удалось проверить систему. Нужно право «Статистика»; повторите попытку.
        </p>
      ) : query.data ? (
        <SnapshotView snapshot={query.data} />
      ) : (
        <p className="text-sm text-ink-muted">Нет данных для отображения.</p>
      )}
    </Section>
  );
}
