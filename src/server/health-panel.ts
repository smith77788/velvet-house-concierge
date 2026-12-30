import { botErrorTimestamp, getBotStatus, type BotStatus } from "@/bot/status";
import { getRelayMetrics, type RelayMetrics } from "@/bot/relay";
import { getAnalyticsHealth, type AnalyticsHealth } from "./analytics";
import { dbAvailable, probeDatabase, sql } from "./db";
import { getJobHealth, safeJobErrorSummary, type JobHealth } from "./job-health";
import { leaderState } from "./cluster-ipc";

export type HealthSeverity = "ok" | "info" | "warning" | "critical";
export type HealthCheckKey =
  "database" | "bot" | "queue" | "notifications" | "imports" | "jobs" | "release" | "analytics";

export type HealthCheck = {
  key: HealthCheckKey;
  label: string;
  severity: HealthSeverity;
  ok: boolean;
  stale: boolean;
  timedOut: boolean;
  timeoutMs: number;
  observedAt: string | null;
  ageMs: number | null;
  summary: string;
  remediation: string;
  evidence: Readonly<Record<string, boolean | number | string | null>>;
};

export type HealthSummary = {
  severity: HealthSeverity;
  status: "healthy" | "degraded" | "unhealthy";
  total: number;
  healthy: number;
  warnings: number;
  critical: number;
  stale: number;
  timedOut: number;
  nextAction: string;
};

export type ReleaseMetadata = {
  commitSha: string | null;
  deploymentId: string | null;
  builtAt: string | null;
  source: "railway" | "build" | "unknown";
};

export type NotificationLag = {
  available: boolean;
  pending: number;
  failed: number;
  dead: number;
  oldestPendingAt: string | null;
  timedOut?: boolean;
  observedAt?: string;
};

export type HealthPanelSnapshot = {
  generatedAt: string;
  release: ReleaseMetadata;
  summary: HealthSummary;
  checks: HealthCheck[];
};

export type HealthPanelInput = {
  now: Date | string | number;
  database: { ok: boolean; latencyMs: number; timedOut?: boolean; observedAt?: string };
  bot: Pick<BotStatus, "enabled" | "started" | "polling" | "pollingSince" | "lastError">;
  relay: RelayMetrics | null;
  notifications: NotificationLag;
  imports: ImportQueueHealth;
  /** Outcomes of the background jobs this process ran. */
  jobs: readonly JobHealth[];
  analytics: AnalyticsHealth;
  /**
   * What the events table itself says. The counters in `analytics` belong to
   * the process that answered this request; with several server processes
   * (WEB_CONCURRENCY) guests' events land in the others too, so only the
   * table tells whether events still arrive.
   */
  analyticsStore?: AnalyticsStoreHealth | null;
  release: ReleaseMetadata;
};

export type AnalyticsStoreHealth = {
  lastEventAt: string | null;
  /** Events stored in the 24 hours before the check. */
  eventsLastDay: number;
};

export type ImportQueueHealth = {
  available: boolean;
  pending: number;
  failed: number;
  lastSuccessfulAt: string | null;
  oldestPendingAt: string | null;
  timedOut?: boolean;
  observedAt?: string;
};

const CHECK_ORDER: readonly HealthCheckKey[] = [
  "database",
  "bot",
  "queue",
  "notifications",
  "imports",
  "jobs",
  "release",
  "analytics",
];

const TIMEOUTS = {
  database: 1_500,
  bot: 500,
  queue: 500,
  notifications: 1_500,
  release: 500,
  analytics: 500,
  jobs: 0,
} as const;

const STALE = {
  /** No events for at least this long before the check can call it stale. */
  analyticsMs: 3 * 60 * 60 * 1000,
  /** …and at least this many usual gaps between events (quiet nights are normal). */
  analyticsGaps: 10,
  notificationsMs: 15 * 60 * 1000,
  importsMs: 15 * 60 * 1000,
  releaseMs: 14 * 24 * 60 * 60 * 1000,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

const severityRank: Record<HealthSeverity, number> = {
  ok: 0,
  info: 1,
  warning: 2,
  critical: 3,
};

function asDate(value: Date | string | number): Date {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

function ageMs(now: Date, observedAt: string | undefined): number {
  if (!observedAt) return 0;
  return Math.max(0, now.getTime() - Date.parse(observedAt));
}

function check(input: {
  key: HealthCheckKey;
  label: string;
  now: Date;
  ok: boolean;
  severity: HealthSeverity;
  stale?: boolean;
  timedOut?: boolean;
  timeoutMs: number;
  observedAt?: string | null;
  summary: string;
  remediation: string;
  evidence: Readonly<Record<string, boolean | number | string | null>>;
}): HealthCheck {
  const observedAt = input.observedAt === undefined ? input.now.toISOString() : input.observedAt;
  return {
    key: input.key,
    label: input.label,
    severity: input.severity,
    ok: input.ok,
    stale: input.stale ?? false,
    timedOut: input.timedOut ?? false,
    timeoutMs: input.timeoutMs,
    observedAt,
    ageMs: observedAt === null ? null : ageMs(input.now, observedAt),
    summary: input.summary,
    remediation: input.remediation,
    evidence: input.evidence,
  };
}

function databaseCheck(input: HealthPanelInput, now: Date): HealthCheck {
  const timedOut = input.database.timedOut === true;
  return check({
    key: "database",
    label: "База данных",
    now,
    ok: input.database.ok && !timedOut,
    severity: input.database.ok && !timedOut ? "ok" : "critical",
    timedOut,
    timeoutMs: TIMEOUTS.database,
    observedAt: input.database.observedAt,
    summary:
      input.database.ok && !timedOut
        ? `БД отвечает за ${Math.max(0, Math.round(input.database.latencyMs))} мс.`
        : timedOut
          ? "Проверка БД превысила таймаут."
          : "БД недоступна или DATABASE_URL не настроен.",
    remediation: "Проверьте DATABASE_URL и Postgres в Railway, затем обновите проверку.",
    evidence: {
      available: input.database.ok,
      latencyMs: Math.max(0, Math.round(input.database.latencyMs)),
    },
  });
}

/** A bot error older than this is history, not a current problem. */
const BOT_ERROR_WINDOW_MS = 60 * 60 * 1000;

function botCheck(input: HealthPanelInput, now: Date): HealthCheck {
  const bot = input.bot;
  const configured = bot.enabled;
  const live = configured && bot.started && bot.polling;
  // lastError is never cleared: one failed send (a guest who blocked the bot,
  // a deleted message) would otherwise keep the card yellow for days.
  const errorAt = botErrorTimestamp(bot.lastError?.at);
  const errorAge =
    errorAt !== null && Date.parse(errorAt) <= now.getTime() ? ageMs(now, errorAt) : null;
  const unknownErrorAge = bot.lastError !== null && errorAge === null;
  const hasRecentError = errorAge != null && errorAge <= BOT_ERROR_WINDOW_MS;
  const hasUnresolvedError = hasRecentError || unknownErrorAge;
  const errorAgo = errorAge == null ? null : formatAgo(errorAge);
  return check({
    key: "bot",
    label: "Бот",
    now,
    ok: live && !hasUnresolvedError,
    severity:
      !configured || !bot.started || !bot.polling ? "critical" : hasUnresolvedError ? "warning" : "ok",
    observedAt: bot.lastError ? (unknownErrorAge ? null : errorAt) : bot.pollingSince ?? undefined,
    timeoutMs: TIMEOUTS.bot,
    summary: !configured
      ? "BOT_TOKEN не настроен."
      : !bot.started
        ? "Бот не запустился."
        : !bot.polling
          ? "Бот не получает сообщения (long polling не активен)."
          : unknownErrorAge
            ? "Бот получает сообщения, но время последней ошибки неизвестно."
            : hasRecentError
              ? `Бот получает сообщения, но ${errorAgo} была ошибка.`
              : errorAgo
                ? `Бот получает сообщения. Последняя ошибка была ${errorAgo}, новых нет.`
                : "Бот получает сообщения.",
    remediation:
      "Проверьте токен бота, что запущена ровно одна реплика, и последние логи Railway. Текст ошибки никому не пересылайте.",
    evidence: {
      enabled: configured,
      started: bot.started,
      polling: bot.polling,
      hasError: hasUnresolvedError,
      lastErrorAgeMs: errorAge,
    },
  });
}

function formatAgo(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "только что";
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} ч назад`;
  return `${Math.round(hours / 24)} дн назад`;
}

function queueCheck(input: HealthPanelInput, now: Date): HealthCheck {
  const relay = input.relay;
  if (!relay) {
    return check({
      key: "queue",
      label: "Очередь пересылки",
      now,
      ok: false,
      severity: "info",
      timeoutMs: TIMEOUTS.queue,
      summary: "Данные очереди пересылки недоступны.",
      remediation: "Обновите проверку; если повторится, проверьте логи запуска в Railway.",
      evidence: { available: false },
    });
  }
  const work = relay.work;
  const delivery = relay.delivery;
  const maxDepth = Math.max(work.depth, delivery.depth);
  const maxCapacity = Math.max(work.capacity, delivery.capacity);
  const maxP95Wait = Math.max(work.waitMs.p95, delivery.waitMs.p95);
  const rejected = work.rejected + delivery.rejected;
  const dropped = work.dropped + delivery.dropped;
  const saturated = maxCapacity > 0 && maxDepth >= maxCapacity;
  const severe = saturated || dropped > 0;
  const degraded = rejected > 0 || maxP95Wait > 5_000 || work.closing || delivery.closing;
  return check({
    key: "queue",
    label: "Очередь пересылки",
    now,
    ok: !severe && !degraded,
    severity: severe ? "critical" : degraded ? "warning" : "ok",
    timeoutMs: TIMEOUTS.queue,
    summary: severe
      ? `Очередь перегружена или потеряла ${dropped} задач.`
      : degraded
        ? `Очередь тормозит: 95% сообщений ждут до ${maxP95Wait} мс, отклонено ${rejected}.`
        : `Очереди работают; заполнено ${maxDepth} из ${maxCapacity}.`,
    remediation:
      "Подождите, пока очередь разберётся, и не рассылайте массово в это время. Сохранённые сообщения вручную повторно не отправляйте.",
    evidence: {
      maxDepth,
      maxCapacity,
      maxP95WaitMs: maxP95Wait,
      rejected,
      dropped,
      closing: work.closing || delivery.closing,
    },
  });
}

function notificationCheck(input: HealthPanelInput, now: Date): HealthCheck {
  const item = input.notifications;
  const observedAt = item.observedAt ?? now.toISOString();
  const pendingAge = ageMs(now, item.oldestPendingAt ?? undefined);
  const stale = item.pending > 0 && pendingAge > STALE.notificationsMs;
  const timedOut = item.timedOut === true;
  const unavailable = !item.available || timedOut;
  const critical = item.dead > 0;
  return check({
    key: "notifications",
    label: "Уведомления",
    now,
    ok: !unavailable && !critical && !stale && item.failed === 0,
    severity: unavailable || critical ? "critical" : stale || item.failed > 0 ? "warning" : "ok",
    stale,
    timedOut,
    timeoutMs: TIMEOUTS.notifications,
    observedAt,
    summary: unavailable
      ? timedOut
        ? "Проверка очереди уведомлений превысила таймаут."
        : "Очередь уведомлений недоступна."
      : `Ожидают ${item.pending}, с ошибкой ${item.failed}, не доставлено ${item.dead}; самое старое ждёт ${Math.round(pendingAge / 1000)} с.`,
    remediation:
      "Посмотрите недоставленные уведомления и логи бота; повторяйте отправку, только убедившись, что сообщение не ушло.",
    evidence: {
      available: item.available,
      pending: item.pending,
      failed: item.failed,
      dead: item.dead,
      oldestLagMs: pendingAge,
    },
  });
}

function releaseCheck(input: HealthPanelInput, now: Date): HealthCheck {
  const release = input.release;
  const builtAge = ageMs(now, release.builtAt ?? undefined);
  const hasBuild = release.builtAt != null;
  const futureBuild =
    release.builtAt != null && Date.parse(release.builtAt) > now.getTime() + 5 * 60 * 1000;
  const stale = hasBuild && builtAge > STALE.releaseMs;
  const unknown = release.commitSha == null && !hasBuild;
  return check({
    key: "release",
    label: "Версия сборки",
    now,
    ok: !unknown && !futureBuild && !stale,
    severity: futureBuild || stale ? "warning" : unknown ? "info" : "ok",
    stale,
    timeoutMs: TIMEOUTS.release,
    observedAt: release.builtAt ?? undefined,
    summary: unknown
      ? "Сервер не знает, из какого коммита собран."
      : futureBuild
        ? "Время сборки находится в будущем относительно сервера."
        : stale
          ? `Сборка старше ${Math.round(builtAge / 86_400_000)} дней.`
          : `Сборка ${release.commitSha?.slice(0, 12) ?? "без коммита"} свежая.`,
    remediation: "Сверьте коммит деплоя в Railway с main.",
    evidence: {
      hasCommitSha: release.commitSha != null,
      hasBuiltAt: hasBuild,
      source: release.source,
      buildAgeMs: hasBuild ? builtAge : null,
    },
  });
}

function analyticsCheck(input: HealthPanelInput, now: Date): HealthCheck {
  const analytics = input.analytics;
  const store = input.analyticsStore ?? null;
  // The table sees every process's events; this process's counters do not.
  const lastEventAt = store ? store.lastEventAt : analytics.lastEventAt;
  const lastEventAge = ageMs(now, lastEventAt ?? undefined);
  const usualGapMs = store && store.eventsLastDay > 0 ? DAY_MS / store.eventsLastDay : 0;
  const staleAfterMs = Math.max(STALE.analyticsMs, usualGapMs * STALE.analyticsGaps);
  const stale = lastEventAt != null && lastEventAge > staleAfterMs;
  const critical = !analytics.available || analytics.recordFailures >= 10;
  // Rejected events are the rate limit doing its job against scripts: shown,
  // but not a fault.
  const warning = analytics.recordFailures > 0 || stale;
  return check({
    key: "analytics",
    label: "Аналитика",
    now,
    ok: !critical && !warning,
    severity: critical ? "critical" : warning ? "warning" : "ok",
    stale,
    timeoutMs: TIMEOUTS.analytics,
    observedAt: lastEventAt ?? undefined,
    summary: !analytics.available
      ? "Хранилище аналитики недоступно."
      : stale
        ? `Нет новых событий ${formatAgo(lastEventAge).replace(" назад", "")}${
            store ? ` (за сутки ${store.eventsLastDay})` : ""
          }.`
        : store
          ? `События приходят: за сутки ${store.eventsLastDay}, последнее ${
              lastEventAt ? formatAgo(lastEventAge) : "ещё не было"
            }. Ошибок записи ${analytics.recordFailures}, отсечено защитой ${analytics.eventsRejected}.`
          : `Принято событий ${analytics.eventsAccepted}, отклонено ${analytics.eventsRejected}, ошибок записи ${analytics.recordFailures}.`,
    remediation:
      "Откройте сайт и каталог сами: если события не появляются, проверьте базу данных и логи Railway по «[analytics]». Сбой аналитики гостям не мешает, но вкладка «Отчёты» перестаёт считать воронку.",
    evidence: {
      available: analytics.available,
      accepted: analytics.eventsAccepted,
      rejected: analytics.eventsRejected,
      failures: analytics.recordFailures,
      eventsLastDay: store ? store.eventsLastDay : null,
      lastEventAgeMs: lastEventAt ? lastEventAge : null,
    },
  });
}

function importQueueCheck(input: HealthPanelInput, now: Date): HealthCheck {
  const item = input.imports;
  const observedAt = item.observedAt ?? now.toISOString();
  const pendingAge = ageMs(now, item.oldestPendingAt ?? undefined);
  const stale = item.pending > 0 && pendingAge > STALE.importsMs;
  const timedOut = item.timedOut === true;
  const unavailable = !item.available || timedOut;
  const failed = item.failed > 0;
  return check({
    key: "imports",
    label: "Импорт анкет",
    now,
    ok: !unavailable && !stale && !failed,
    severity: unavailable ? "info" : stale || failed ? "warning" : "ok",
    stale,
    timedOut,
    timeoutMs: TIMEOUTS.notifications,
    observedAt,
    summary: unavailable
      ? timedOut
        ? "Проверка очереди импорта превысила таймаут."
        : "Очередь импорта ещё не инициализирована или недоступна."
      : `Ожидают ${item.pending}, ошибок ${item.failed}; последний успешный импорт ${
          item.lastSuccessfulAt ? item.lastSuccessfulAt : "не найден"
        }.`,
    remediation:
      "Разберите ошибки в разделе «Импорт»: проверьте исходный пост и не публикуйте сомнительный черновик без проверки.",
    evidence: {
      available: item.available,
      pending: item.pending,
      failed: item.failed,
      lastSuccessfulAt: item.lastSuccessfulAt,
      oldestLagMs: item.oldestPendingAt ? pendingAge : null,
    },
  });
}

/** Failed passes in a row after which a job counts as broken, not unlucky. */
const JOB_CRITICAL_FAILURES = 3;

function jobsCheck(input: HealthPanelInput, now: Date): HealthCheck {
  const failing = input.jobs
    .filter((job) => job.failuresInRow > 0)
    .sort((a, b) => b.failuresInRow - a.failuresInRow);
  const broken = failing.some((job) => job.failuresInRow >= JOB_CRITICAL_FAILURES);
  const latest = input.jobs.reduce<string | undefined>(
    (at, job) => (!at || job.lastRunAt > at ? job.lastRunAt : at),
    undefined,
  );
  const worst = failing[0];
  return check({
    key: "jobs",
    label: "Фоновые задачи",
    now,
    ok: failing.length === 0,
    severity: broken ? "critical" : failing.length ? "warning" : input.jobs.length ? "ok" : "info",
    timeoutMs: TIMEOUTS.jobs,
    observedAt: latest,
    summary: !input.jobs.length
      ? "С запуска сервера фоновые задачи ещё не выполнялись на этом экземпляре."
      : failing.length
        ? `Сбои: ${failing
            .map((job) => `${job.label} (${job.failuresInRow} подряд)`)
            .join(", ")}. Последняя ошибка: ${safeJobErrorSummary(worst?.lastError) ?? "—"}`
        : `Работают без сбоев: ${input.jobs.map((job) => job.label).join(", ")}.`,
    remediation:
      "Откройте логи Railway по названию задачи: чаще всего это база, токен бота или переменная окружения. Задача повторится сама на следующем запуске.",
    evidence: {
      observed: input.jobs.length,
      failing: failing.length,
      worst: worst?.name ?? null,
      worstFailuresInRow: worst?.failuresInRow ?? 0,
      worstLastOkAt: worst?.lastOkAt ?? null,
    },
  });
}

export function summarizeHealthChecks(checks: readonly HealthCheck[]): HealthSummary {
  const critical = checks.filter((item) => item.severity === "critical").length;
  const warnings = checks.filter((item) => item.severity === "warning").length;
  const stale = checks.filter((item) => item.stale).length;
  const timedOut = checks.filter((item) => item.timedOut).length;
  const healthy = checks.filter((item) => item.severity === "ok").length;
  const severity = checks.reduce<HealthSeverity>(
    (worst, item) => (severityRank[item.severity] > severityRank[worst] ? item.severity : worst),
    "ok",
  );
  const status =
    severity === "critical" ? "unhealthy" : severity === "warning" ? "degraded" : "healthy";
  return {
    severity,
    status,
    total: checks.length,
    healthy,
    warnings,
    critical,
    stale,
    timedOut,
    nextAction:
      critical > 0
        ? "Не меняйте ничего рискованного, пока не почините то, что отмечено «КРИТИЧНО» ниже."
        : warnings > 0 || stale > 0
          ? "Разберите предупреждения ниже и обновите проверку."
          : "Всё в порядке, ничего делать не нужно.",
  };
}

export function buildHealthPanelSnapshot(input: HealthPanelInput): HealthPanelSnapshot {
  const now = asDate(input.now);
  const byKey: Record<HealthCheckKey, HealthCheck> = {
    database: databaseCheck(input, now),
    bot: botCheck(input, now),
    queue: queueCheck(input, now),
    notifications: notificationCheck(input, now),
    imports: importQueueCheck(input, now),
    jobs: jobsCheck(input, now),
    release: releaseCheck(input, now),
    analytics: analyticsCheck(input, now),
  };
  const checks = CHECK_ORDER.map((key) => byKey[key]);
  return {
    generatedAt: now.toISOString(),
    release: input.release,
    summary: summarizeHealthChecks(checks),
    checks,
  };
}

function firstEnv(env: NodeJS.ProcessEnv, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = env[key]?.trim();
    if (value) return value.slice(0, 160);
  }
  return null;
}

export function releaseMetadataFromEnv(env: NodeJS.ProcessEnv = process.env): ReleaseMetadata {
  const railwayCommit = firstEnv(env, ["RAILWAY_GIT_COMMIT_SHA", "RAILWAY_GIT_COMMIT"]);
  const commitSha = railwayCommit ?? firstEnv(env, ["GIT_COMMIT_SHA", "COMMIT_SHA", "RELEASE_SHA"]);
  const railwayTime = firstEnv(env, ["RAILWAY_DEPLOYMENT_CREATED_AT", "RAILWAY_DEPLOYED_AT"]);
  const builtAt = firstEnv(env, ["BUILD_TIME", "BUILT_AT", "RELEASE_BUILT_AT"]) ?? railwayTime;
  return {
    commitSha: commitSha && /^[0-9a-f]{7,64}$/i.test(commitSha) ? commitSha : null,
    deploymentId: firstEnv(env, ["RAILWAY_DEPLOYMENT_ID"]),
    builtAt: builtAt && !Number.isNaN(Date.parse(builtAt)) ? new Date(builtAt).toISOString() : null,
    source: railwayCommit || railwayTime ? "railway" : commitSha || builtAt ? "build" : "unknown",
  };
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<{ value?: T; timedOut: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((resolve) => {
    timer = setTimeout(() => resolve(undefined as never), timeoutMs);
    timer.unref?.();
  });
  const value = await Promise.race([promise, timeout]);
  if (timer) clearTimeout(timer);
  return { value: value as T | undefined, timedOut: value === undefined };
}

async function notificationLag(now: Date): Promise<NotificationLag> {
  if (!dbAvailable())
    return {
      available: false,
      pending: 0,
      failed: 0,
      dead: 0,
      oldestPendingAt: null,
      observedAt: now.toISOString(),
    };
  try {
    const database = sql();
    const [table] = await database<{ jobs: boolean }[]>`
      SELECT to_regclass('public.crm_automation_jobs') IS NOT NULL AS jobs`;
    if (!table?.jobs) {
      return {
        available: false,
        pending: 0,
        failed: 0,
        dead: 0,
        oldestPendingAt: null,
        observedAt: now.toISOString(),
      };
    }
    const [row] = await database<
      { pending: number; failed: number; dead: number; oldest_pending_at: string | null }[]
    >`
      SELECT
        COUNT(*) FILTER (WHERE status IN ('queued', 'retry', 'processing'))::int AS pending,
        COUNT(*) FILTER (WHERE status = 'retry')::int AS failed,
        COUNT(*) FILTER (WHERE status = 'dead')::int AS dead,
        MIN(created_at) FILTER (WHERE status IN ('queued', 'retry', 'processing')) AS oldest_pending_at
      FROM crm_automation_jobs`;
    return {
      available: true,
      pending: row?.pending ?? 0,
      failed: row?.failed ?? 0,
      dead: row?.dead ?? 0,
      oldestPendingAt: row?.oldest_pending_at
        ? new Date(row.oldest_pending_at).toISOString()
        : null,
      observedAt: now.toISOString(),
    };
  } catch (error) {
    console.error(
      "[health-panel] notification probe failed:",
      error instanceof Error ? error.name : "unknown",
    );
    return {
      available: false,
      pending: 0,
      failed: 0,
      dead: 0,
      oldestPendingAt: null,
      observedAt: now.toISOString(),
    };
  }
}

async function importQueueHealth(now: Date): Promise<ImportQueueHealth> {
  const unavailable = {
    available: false,
    pending: 0,
    failed: 0,
    lastSuccessfulAt: null,
    oldestPendingAt: null,
    observedAt: now.toISOString(),
  } satisfies ImportQueueHealth;
  if (!dbAvailable()) return unavailable;
  try {
    const database = sql();
    const [table] = await database<{ jobs: boolean }[]>`
      SELECT to_regclass('public.profile_import_jobs') IS NOT NULL AS jobs`;
    if (!table?.jobs) return unavailable;
    const [row] = await database<
      {
        pending: number;
        failed: number;
        last_successful_at: string | null;
        oldest_pending_at: string | null;
      }[]
    >`
      SELECT
        COUNT(*) FILTER (WHERE status IN ('preview', 'draft'))::int AS pending,
        COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
        MAX(completed_at) FILTER (WHERE status = 'published') AS last_successful_at,
        MIN(updated_at) FILTER (WHERE status IN ('preview', 'draft')) AS oldest_pending_at
      FROM profile_import_jobs`;
    return {
      available: true,
      pending: row?.pending ?? 0,
      failed: row?.failed ?? 0,
      lastSuccessfulAt: row?.last_successful_at
        ? new Date(row.last_successful_at).toISOString()
        : null,
      oldestPendingAt: row?.oldest_pending_at
        ? new Date(row.oldest_pending_at).toISOString()
        : null,
      observedAt: now.toISOString(),
    };
  } catch (error) {
    console.error(
      "[health-panel] import queue probe failed:",
      error instanceof Error ? error.name : "unknown",
    );
    return unavailable;
  }
}

/** Last stored event and the last day's volume, straight from the events table. */
async function analyticsStoreHealth(): Promise<AnalyticsStoreHealth | null> {
  if (!dbAvailable()) return null;
  try {
    const database = sql();
    const [table] = await database<{ events: boolean }[]>`
      SELECT to_regclass('public.events') IS NOT NULL AS events`;
    if (!table?.events) return { lastEventAt: null, eventsLastDay: 0 };
    const [row] = await database<{ last_at: string | null; day: number }[]>`
      SELECT
        (SELECT MAX(created_at) FROM events) AS last_at,
        (SELECT COUNT(*)::int FROM events WHERE created_at > now() - interval '24 hours') AS day`;
    return {
      lastEventAt: row?.last_at ? new Date(row.last_at).toISOString() : null,
      eventsLastDay: row?.day ?? 0,
    };
  } catch (error) {
    console.error(
      "[health-panel] analytics probe failed:",
      error instanceof Error ? error.name : "unknown",
    );
    return null;
  }
}

export async function collectHealthPanel(now = new Date()): Promise<HealthPanelSnapshot> {
  const observedAt = now.toISOString();
  const databaseProbe = await withTimeout(probeDatabase(TIMEOUTS.database), TIMEOUTS.database);
  const [notificationsProbe, importsProbe, analyticsProbe] = await Promise.all([
    withTimeout(notificationLag(now), TIMEOUTS.notifications),
    withTimeout(importQueueHealth(now), TIMEOUTS.notifications),
    withTimeout(analyticsStoreHealth(), TIMEOUTS.notifications),
  ]);
  const database = databaseProbe.value ?? { ok: false, latencyMs: TIMEOUTS.database };
  const notifications = notificationsProbe.value ?? {
    available: false,
    pending: 0,
    failed: 0,
    dead: 0,
    oldestPendingAt: null,
    observedAt,
  };
  if (notificationsProbe.timedOut) notifications.timedOut = true;
  const imports = importsProbe.value ?? {
    available: false,
    pending: 0,
    failed: 0,
    lastSuccessfulAt: null,
    oldestPendingAt: null,
    observedAt,
  };
  if (importsProbe.timedOut) imports.timedOut = true;
  // In a "web" process the bot's queues and the jobs live in the leader:
  // show its last report, not this process's empty counters.
  const leader = leaderState();
  return buildHealthPanelSnapshot({
    now,
    database: { ...database, timedOut: databaseProbe.timedOut },
    bot: getBotStatus(),
    relay: (leader?.relay as RelayMetrics | undefined) ?? getRelayMetrics(),
    notifications,
    imports,
    jobs: (leader?.jobs as JobHealth[] | undefined) ?? getJobHealth(),
    analytics: getAnalyticsHealth(dbAvailable()),
    analyticsStore: analyticsProbe.value ?? null,
    release: releaseMetadataFromEnv(),
  });
}
