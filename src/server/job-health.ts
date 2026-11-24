import { redact } from "@/bot/status";

// Background jobs (cleanups, reminders, backups, SLA, marketing…) reported
// failures only to the server log, so a job that quietly stopped working was
// invisible in the admin panel. Each pass now notes its outcome here and the
// health panel shows the jobs that failed. Per process: a pass that another
// instance ran under the shared lock is that instance's to report.

export type JobName =
  | "lead-retention"
  | "client-retention"
  | "geography"
  | "reminders"
  | "privacy"
  | "crm-automation"
  | "marketing"
  | "backup"
  | "crypto-reconciliation"
  | "premieres"
  | "scheduled-posts"
  | "ai-content"
  | "ai-duty";

export const JOB_LABEL: Record<JobName, string> = {
  "lead-retention": "Очистка старых заявок",
  "client-retention": "Очистка базы клиентов",
  geography: "Города и страны",
  reminders: "Напоминания и дайджест",
  privacy: "Исчезающие сообщения",
  "crm-automation": "SLA и эскалации",
  marketing: "Маркетинг",
  backup: "Резервные копии",
  "crypto-reconciliation": "Сверка крипто-платежей",
  premieres: "Премьеры ресурсов",
  "scheduled-posts": "Отложенные посты",
  "ai-content": "Автопилот постов (ИИ)",
  "ai-duty": "ИИ-дежурный: напоминания и отчёт",
};

export type JobHealth = {
  name: JobName;
  label: string;
  lastRunAt: string;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  /** Short, redacted text of the last failure. */
  lastError: string | null;
  /** Failed passes since the last good one. */
  failuresInRow: number;
};

const jobs = new Map<JobName, JobHealth>();

/** Printable failure text without secrets or long numbers (ids, phones). */
function errorSummary(error: unknown): string {
  const raw = error instanceof Error ? error.message || error.name : String(error);
  return redact(raw)
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\d{5,}/g, "…")
    .trim()
    .slice(0, 160);
}

/** Record one pass of a job: no error means it succeeded. */
export function noteJob(name: JobName, error?: unknown, now = new Date()): void {
  const at = now.toISOString();
  const prev = jobs.get(name);
  const failed = error !== undefined && error !== null;
  jobs.set(name, {
    name,
    label: JOB_LABEL[name],
    lastRunAt: at,
    lastOkAt: failed ? (prev?.lastOkAt ?? null) : at,
    lastErrorAt: failed ? at : (prev?.lastErrorAt ?? null),
    lastError: failed ? errorSummary(error) : (prev?.lastError ?? null),
    failuresInRow: failed ? (prev?.failuresInRow ?? 0) + 1 : 0,
  });
}

export function getJobHealth(): JobHealth[] {
  return [...jobs.values()].map((job) => ({ ...job }));
}

/** Test-only reset. */
export function resetJobHealthForTest(): void {
  jobs.clear();
}
