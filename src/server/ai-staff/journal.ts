import { dbAvailable, ensureSchema, sql } from "../db";

// Every request the AI employee makes: which task, which provider and model
// answered, how long it took, whether it failed and why. The owner sees today's
// totals in the bot; the daily limit counts these rows. Texts are not stored —
// only their lengths — so the journal holds no client data.

export type AiActionRow = {
  task: string;
  provider: string;
  model: string;
  ok: boolean;
  ms: number;
  error?: string | null;
  inputChars: number;
  outputChars: number;
};

let _ready: Promise<void> | null = null;
function ensureJournal(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS ai_actions (
        id BIGSERIAL PRIMARY KEY,
        at TIMESTAMPTZ NOT NULL DEFAULT now(),
        task TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT '',
        ok BOOLEAN NOT NULL,
        ms INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        input_chars INTEGER NOT NULL DEFAULT 0,
        output_chars INTEGER NOT NULL DEFAULT 0
      )`;
    await sql()`CREATE INDEX IF NOT EXISTS idx_ai_actions_at ON ai_actions(at DESC)`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export async function recordAiAction(row: AiActionRow): Promise<void> {
  if (!dbAvailable()) return;
  try {
    await ensureJournal();
    await sql()`
      INSERT INTO ai_actions (task, provider, model, ok, ms, error, input_chars, output_chars)
      VALUES (${row.task.slice(0, 40)}, ${row.provider}, ${row.model.slice(0, 80)}, ${row.ok},
        ${Math.max(0, Math.round(row.ms))}, ${row.error?.slice(0, 300) ?? null},
        ${row.inputChars}, ${row.outputChars})`;
  } catch (e) {
    console.warn("[ai-staff] journal write failed:", e instanceof Error ? e.message : e);
  }
}

export type AiDayStats = {
  total: number;
  ok: number;
  failed: number;
  byProvider: { provider: string; ok: number; failed: number }[];
};

/** Today's requests (Moscow day). Zeros when there is no database. */
export async function aiDayStats(): Promise<AiDayStats> {
  const empty: AiDayStats = { total: 0, ok: 0, failed: 0, byProvider: [] };
  if (!dbAvailable()) return empty;
  try {
    await ensureJournal();
    const rows = await sql()<{ provider: string; ok: number; failed: number }[]>`
      SELECT provider,
        COUNT(*) FILTER (WHERE ok)::int AS ok,
        COUNT(*) FILTER (WHERE NOT ok)::int AS failed
      FROM ai_actions
      WHERE at >= date_trunc('day', now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow'
      GROUP BY provider ORDER BY provider`;
    const ok = rows.reduce((a, r) => a + r.ok, 0);
    const failed = rows.reduce((a, r) => a + r.failed, 0);
    return { total: ok + failed, ok, failed, byProvider: rows };
  } catch (e) {
    console.warn("[ai-staff] journal read failed:", e instanceof Error ? e.message : e);
    return empty;
  }
}

/** Keep the journal small: rows older than 90 days go. */
export async function pruneAiActions(days = 90): Promise<void> {
  if (!dbAvailable()) return;
  try {
    await ensureJournal();
    await sql()`DELETE FROM ai_actions WHERE at < now() - make_interval(days => ${days})`;
  } catch {
    /* best effort */
  }
}

export type AiActionView = {
  at: string;
  task: string;
  provider: string;
  model: string;
  ok: boolean;
  ms: number;
  error: string | null;
};

/** The latest requests, newest first, for the admin panel. */
export async function recentAiActions(limit = 15): Promise<AiActionView[]> {
  if (!dbAvailable()) return [];
  try {
    await ensureJournal();
    const rows = await sql()<
      {
        at: Date | string;
        task: string;
        provider: string;
        model: string;
        ok: boolean;
        ms: number;
        error: string | null;
      }[]
    >`SELECT at, task, provider, model, ok, ms, error FROM ai_actions ORDER BY id DESC LIMIT ${limit}`;
    return rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
  } catch {
    return [];
  }
}

export type FailureKind =
  "auth" | "quota" | "model" | "timeout" | "format" | "refused" | "network" | "other";
export type FailureCounts = Partial<Record<FailureKind, number>>;

/** Classify the bounded technical messages we record, never repeat raw errors to the chat. */
export function summarizeFailures(rows: { error: string | null; n: number }[]): FailureCounts {
  const result: FailureCounts = {};
  for (const { error, n } of rows) {
    const text = error ?? "";
    const kind: FailureKind = /401|403|ключ.*не принят/i.test(text)
      ? "auth"
      : /429|quota|лимит/i.test(text)
        ? "quota"
        : /не ответила за|timeout|aborterror/i.test(text)
          ? "timeout"
          : /404|модель.*недоступна|^модель:/i.test(text)
            ? "model"
            : /JSON|пустой ответ/i.test(text)
              ? "format"
              : /отказ модели/i.test(text)
                ? "refused"
                : /HTTP 5\d\d|сеть|network|TypeError/i.test(text)
                  ? "network"
                  : "other";
    result[kind] = (result[kind] ?? 0) + Number(n);
  }
  return result;
}

export async function recentFailureCounts(): Promise<FailureCounts> {
  if (!dbAvailable()) return {};
  try {
    await ensureJournal();
    const rows = await sql()<{ error: string | null; n: number }[]>`
      SELECT error, COUNT(*)::int AS n FROM ai_actions
      WHERE NOT ok AND at > now() - interval '24 hours' GROUP BY error`;
    return summarizeFailures(rows);
  } catch {
    return {};
  }
}
