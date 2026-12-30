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
  /** Fixed operational category of the last failure; never raw text. */
  lastError: string | null;
  /** Failed passes since the last good one. */
  failuresInRow: number;
};

const jobs = new Map<JobName, JobHealth>();

// Error messages can contain arbitrary customer text, URLs and credentials.
// Only an exact, fixed code/name is classified; do not read message, stack,
// cause, inherited accessors or call an object's toString.
const ERROR_SUMMARY = {
  connection: "Проблема соединения",
  dns: "Ошибка DNS",
  timeout: "Превышен таймаут",
  database: "Ошибка доступности базы данных",
  cancelled: "Операция отменена или прервана",
  unknown: "Причина не классифицирована",
} as const;

function ownData(error: unknown, key: "code" | "name"): unknown {
  if (error === null || typeof error !== "object") return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(error, key);
    return descriptor && "value" in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

function errorSummary(error: unknown): string {
  switch (ownData(error, "code")) {
    case "ECONNREFUSED":
    case "ECONNRESET":
    case "EPIPE":
    case "ENETUNREACH":
    case "EHOSTUNREACH":
      return ERROR_SUMMARY.connection;
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return ERROR_SUMMARY.dns;
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
    case "UND_ERR_HEADERS_TIMEOUT":
      return ERROR_SUMMARY.timeout;
    case "08000":
    case "08001":
    case "08003":
    case "08006":
    case "57P01":
    case "53300":
    case "28P01":
      return ERROR_SUMMARY.database;
    case "57014":
      return ERROR_SUMMARY.cancelled;
  }
  switch (ownData(error, "name")) {
    case "TimeoutError":
      return ERROR_SUMMARY.timeout;
    case "AbortError":
      return ERROR_SUMMARY.cancelled;
    default:
      return ERROR_SUMMARY.unknown;
  }
}

/** A web process can receive a legacy leader's raw string during a rollout. */
export function safeJobErrorSummary(value: unknown): string | null {
  if (value == null) return null;
  return Object.values(ERROR_SUMMARY).find((label) => label === value) ?? ERROR_SUMMARY.unknown;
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
