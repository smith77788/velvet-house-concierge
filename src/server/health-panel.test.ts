import { describe, expect, it } from "vitest";
import { getJobHealth, noteJob, resetJobHealthForTest } from "./job-health";
import {
  buildHealthPanelSnapshot,
  releaseMetadataFromEnv,
  summarizeHealthChecks,
  type HealthPanelInput,
} from "./health-panel";

const NOW = new Date("2026-10-15T12:00:00.000Z");

function input(overrides: Partial<HealthPanelInput> = {}): HealthPanelInput {
  return {
    now: NOW,
    database: { ok: true, latencyMs: 18 },
    bot: {
      enabled: true,
      started: true,
      polling: true,
      pollingSince: "2026-10-15T11:55:00.000Z",
      lastError: null,
    },
    relay: {
      capturedAt: NOW.toISOString(),
      work: {
        name: "relay-work",
        active: 1,
        pending: 0,
        depth: 1,
        capacity: 260,
        closing: false,
        enqueued: 20,
        completed: 19,
        failed: 0,
        rejected: 0,
        dropped: 0,
        waitMs: { last: 10, average: 10, p95: 10 },
        runMs: { last: 20, average: 20, p95: 20 },
      },
      delivery: {
        name: "relay-delivery",
        active: 0,
        pending: 0,
        depth: 0,
        capacity: 520,
        closing: false,
        enqueued: 20,
        completed: 20,
        failed: 0,
        rejected: 0,
        dropped: 0,
        waitMs: { last: 0, average: 0, p95: 0 },
        runMs: { last: 20, average: 20, p95: 20 },
      },
    },
    notifications: {
      available: true,
      pending: 0,
      failed: 0,
      dead: 0,
      oldestPendingAt: null,
      observedAt: NOW.toISOString(),
    },
    imports: {
      available: true,
      pending: 0,
      failed: 0,
      lastSuccessfulAt: "2026-10-15T11:30:00.000Z",
      oldestPendingAt: null,
      observedAt: NOW.toISOString(),
    },
    jobs: [
      {
        name: "reminders",
        label: "Напоминания и дайджест",
        lastRunAt: "2026-10-15T11:58:00.000Z",
        lastOkAt: "2026-10-15T11:58:00.000Z",
        lastErrorAt: null,
        lastError: null,
        failuresInRow: 0,
      },
    ],
    analytics: {
      available: true,
      eventsAccepted: 20,
      eventsRejected: 0,
      recordFailures: 0,
      latency: { count: 20, totalMs: 200, maxMs: 30, buckets: [] },
      lastEventAt: "2026-10-15T11:59:00.000Z",
    },
    release: {
      commitSha: "abcdef1234567890",
      deploymentId: "dep-123",
      builtAt: "2026-10-15T10:00:00.000Z",
      source: "railway",
    },
    ...overrides,
  };
}

describe("health panel contract", () => {
  it("produces a deterministic ordered healthy snapshot without PII", () => {
    const first = buildHealthPanelSnapshot(input());
    const second = buildHealthPanelSnapshot(input());
    expect(first).toEqual(second);
    expect(first.checks.map((check) => check.key)).toEqual([
      "database",
      "bot",
      "queue",
      "notifications",
      "imports",
      "jobs",
      "release",
      "analytics",
    ]);
    expect(first.summary).toMatchObject({ status: "healthy", severity: "ok", critical: 0 });
    expect(JSON.stringify(first)).not.toMatch(/telegram|contact|guest|email|token/i);
  });

  it("shows failing background jobs and escalates repeated failures", () => {
    const failing = (failuresInRow: number) =>
      buildHealthPanelSnapshot(
        input({
          jobs: [
            {
              name: "backup",
              label: "Резервные копии",
              lastRunAt: "2026-10-15T11:50:00.000Z",
              lastOkAt: null,
              lastErrorAt: "2026-10-15T11:50:00.000Z",
              lastError: "Проблема соединения",
              failuresInRow,
            },
          ],
        }),
      ).checks.find((check) => check.key === "jobs");
    expect(failing(1)).toMatchObject({ severity: "warning", ok: false });
    expect(failing(1)?.summary).toMatch(/Резервные копии \(1 подряд\).*Проблема соединения/);
    expect(failing(3)).toMatchObject({ severity: "critical" });
    const idle = buildHealthPanelSnapshot(input({ jobs: [] })).checks.find(
      (check) => check.key === "jobs",
    );
    expect(idle).toMatchObject({ severity: "info" });
  });

  it("keeps private background error text out of the actual noteJob-to-snapshot path", () => {
    resetJobHealthForTest();
    try {
      noteJob("backup", Object.assign(new Error("PRIVATE_NAME synthetic@example.invalid key=PRIVATE_KEY"), {
        code: "ECONNREFUSED",
      }), NOW);
      const snapshot = buildHealthPanelSnapshot(input({ jobs: getJobHealth() }));
      const jobs = snapshot.checks.find((check) => check.key === "jobs");
      expect(jobs).toMatchObject({ severity: "warning", ok: false });
      expect(JSON.stringify(snapshot)).not.toMatch(/PRIVATE_|synthetic@example\.invalid/);
      expect(JSON.stringify(getJobHealth())).not.toMatch(/PRIVATE_|synthetic@example\.invalid/);
      expect(jobs?.summary).toContain("Проблема соединения");
      noteJob("backup", undefined, NOW);
      expect(buildHealthPanelSnapshot(input({ jobs: getJobHealth() })).checks.find(
        (check) => check.key === "jobs",
      )).toMatchObject({ severity: "ok" });
    } finally {
      resetJobHealthForTest();
    }
  });

  it("projects a legacy leader's error text to a safe category at the snapshot boundary", () => {
    const legacy = input().jobs[0];
    const snapshot = buildHealthPanelSnapshot(input({
      jobs: [{ ...legacy, failuresInRow: 3, lastError: "PRIVATE_LEGACY synthetic@example.invalid" }],
    }));
    const jobs = snapshot.checks.find((check) => check.key === "jobs");
    expect(jobs).toMatchObject({ severity: "critical", ok: false });
    expect(JSON.stringify(snapshot)).not.toMatch(/PRIVATE_LEGACY|synthetic@example\.invalid/);
    expect(jobs?.summary).toContain("Причина не классифицирована");
  });

  it("marks stale notifications and analytics with operator actions", () => {
    const result = buildHealthPanelSnapshot(
      input({
        notifications: {
          available: true,
          pending: 3,
          failed: 1,
          dead: 0,
          oldestPendingAt: "2026-10-15T11:20:00.000Z",
          observedAt: NOW.toISOString(),
        },
        analytics: {
          available: true,
          eventsAccepted: 4,
          eventsRejected: 0,
          recordFailures: 0,
          latency: { count: 4, totalMs: 40, maxMs: 20, buckets: [] },
          lastEventAt: "2026-10-15T08:00:00.000Z",
        },
        imports: {
          available: true,
          pending: 2,
          failed: 1,
          lastSuccessfulAt: "2026-10-15T09:00:00.000Z",
          oldestPendingAt: "2026-10-15T11:20:00.000Z",
          observedAt: NOW.toISOString(),
        },
      }),
    );
    const notifications = result.checks.find((check) => check.key === "notifications");
    const analytics = result.checks.find((check) => check.key === "analytics");
    const imports = result.checks.find((check) => check.key === "imports");
    expect(notifications).toMatchObject({ severity: "warning", stale: true });
    expect(analytics).toMatchObject({ severity: "warning", stale: true });
    expect(imports).toMatchObject({ severity: "warning", stale: true });
    expect(imports?.remediation).toMatch(/failed|импорт/i);
    expect(notifications?.remediation).toMatch(/недоставлен/i);
    expect(result.summary.status).toBe("degraded");
  });

  it("judges analytics by the events table, not this process's counters", () => {
    // Another server process took the guests' events: this one last saw one
    // four hours ago, but the table got one a minute ago.
    const busy = buildHealthPanelSnapshot(
      input({
        analytics: {
          available: true,
          eventsAccepted: 4,
          eventsRejected: 3,
          recordFailures: 0,
          latency: { count: 4, totalMs: 40, maxMs: 20, buckets: [] },
          lastEventAt: "2026-10-15T08:00:00.000Z",
        },
        analyticsStore: { lastEventAt: "2026-10-15T11:59:00.000Z", eventsLastDay: 300 },
      }),
    ).checks.find((check) => check.key === "analytics");
    expect(busy).toMatchObject({ severity: "ok", stale: false });
    expect(busy?.summary).toMatch(/за сутки 300/);

    // A quiet site (20 events a day) is not stale after four quiet hours…
    const quiet = buildHealthPanelSnapshot(
      input({
        analyticsStore: { lastEventAt: "2026-10-15T08:00:00.000Z", eventsLastDay: 20 },
      }),
    ).checks.find((check) => check.key === "analytics");
    expect(quiet).toMatchObject({ severity: "ok", stale: false });

    // …but a busy one is.
    const broken = buildHealthPanelSnapshot(
      input({
        analyticsStore: { lastEventAt: "2026-10-15T08:00:00.000Z", eventsLastDay: 300 },
      }),
    ).checks.find((check) => check.key === "analytics");
    expect(broken).toMatchObject({ severity: "warning", stale: true });
    expect(broken?.summary).toMatch(/Нет новых событий 4 ч/);
  });

  it("keeps the bot yellow only for a recent error", () => {
    const bot = (at: string) =>
      buildHealthPanelSnapshot(
        input({
          bot: {
            enabled: true,
            started: true,
            polling: true,
            pollingSince: "2026-10-11T12:00:00.000Z",
            lastError: { message: "GrammyError: Forbidden: bot was blocked by the user", at },
          },
        }),
      ).checks.find((check) => check.key === "bot");
    const old = bot("2026-10-12T12:00:00.000Z");
    expect(old).toMatchObject({ severity: "ok", ok: true });
    expect(old?.summary).toMatch(/Последняя ошибка была 3 дн назад/);
    expect(old?.summary).not.toMatch(/blocked/);
    const fresh = bot("2026-10-15T11:50:00.000Z");
    expect(fresh).toMatchObject({ severity: "warning", ok: false });
    expect(fresh?.summary).toMatch(/10 мин назад была ошибка/);
  });

  it("makes database timeout and queue loss critical", () => {
    const result = buildHealthPanelSnapshot(
      input({
        database: { ok: false, latencyMs: 1500, timedOut: true },
        relay: {
          ...input().relay!,
          work: { ...input().relay!.work, depth: 260, dropped: 2 },
        },
      }),
    );
    expect(result.summary).toMatchObject({
      status: "unhealthy",
      severity: "critical",
      critical: 2,
    });
    expect(result.checks.find((check) => check.key === "database")).toMatchObject({
      timedOut: true,
      severity: "critical",
    });
    expect(result.checks.find((check) => check.key === "queue")).toMatchObject({
      severity: "critical",
    });
  });

  it("normalizes only allowlisted release metadata and handles unknown freshness", () => {
    const release = releaseMetadataFromEnv({
      RAILWAY_GIT_COMMIT_SHA: "abcdef1234567",
      RAILWAY_DEPLOYMENT_ID: "deployment-safe",
      BUILD_TIME: "2026-10-15T11:00:00Z",
      BOT_TOKEN: "should-not-appear",
    });
    expect(release).toEqual({
      commitSha: "abcdef1234567",
      deploymentId: "deployment-safe",
      builtAt: "2026-10-15T11:00:00.000Z",
      source: "railway",
    });
    const unknown = releaseMetadataFromEnv({});
    expect(unknown).toMatchObject({ commitSha: null, builtAt: null, source: "unknown" });
    expect(JSON.stringify(unknown)).not.toContain("should-not-appear");
  });

  it("uses worst severity and deterministic remediation in summaries", () => {
    const checks = buildHealthPanelSnapshot(input()).checks;
    expect(summarizeHealthChecks(checks)).toEqual(buildHealthPanelSnapshot(input()).summary);
  });
});

describe("bot error time evidence", () => {
  const bot = (at: string, polling = true) =>
    buildHealthPanelSnapshot(
      input({
        bot: {
          ...input().bot,
          polling,
          lastError: { message: "synthetic private marker", at },
        },
      }),
    ).checks.find((check) => check.key === "bot")!;

  it.each([
    "",
    "private://synthetic.invalid/secret",
    "2026-02-30T00:00:00.000Z",
    "2026-10-15T12:01:00.000Z",
  ])("treats invalid or future error time as unknown (%s)", (at) => {
    const result = bot(at);
    expect(result).toMatchObject({
      severity: "warning",
      ok: false,
      observedAt: null,
      ageMs: null,
      evidence: { hasError: true, lastErrorAgeMs: null },
    });
    expect(result.summary).toMatch(/время.*неизвестно/i);
    expect(JSON.stringify(result)).not.toMatch(/synthetic|NaN|только что/);
  });

  it("keeps unavailable polling critical even when the error time is unknown", () => {
    expect(bot("", false)).toMatchObject({
      severity: "critical",
      ok: false,
      observedAt: null,
      ageMs: null,
      evidence: { lastErrorAgeMs: null },
    });
  });

  it("preserves trustworthy recent and old ages", () => {
    expect(bot("2026-10-15T11:50:00.000Z")).toMatchObject({
      severity: "warning",
      observedAt: "2026-10-15T11:50:00.000Z",
      ageMs: 600000,
      evidence: { lastErrorAgeMs: 600000 },
    });
    expect(bot("2026-10-12T12:00:00.000Z")).toMatchObject({
      severity: "ok",
      observedAt: "2026-10-12T12:00:00.000Z",
      ageMs: 259200000,
      evidence: { lastErrorAgeMs: 259200000 },
    });
  });
});
