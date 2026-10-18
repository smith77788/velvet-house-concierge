import { dbAvailable, ensureSchema, sql } from "./db";

/** Durable operator-facing state for Telegram profile imports. */
export type ImportJobStatus = "preview" | "draft" | "published" | "cancelled" | "failed";

export type ImportJobSnapshot = {
  id: string;
  status: ImportJobStatus;
  operatorId: number;
  profileId: string | null;
  sourceKey: string | null;
  sourceLabel: string | null;
  name: string | null;
  citySlug: string | null;
  recognized: string[];
  missing: string[];
  warnings: string[];
  skippedMedia: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

export type ImportJobInput = {
  id: string;
  operatorId: number;
  profileId?: string | null;
  sourceKey?: string | null;
  sourceLabel?: string | null;
  name?: string | null;
  citySlug?: string | null;
  recognized?: readonly string[];
  missing?: readonly string[];
  warnings?: readonly string[];
  skippedMedia?: number;
  status?: ImportJobStatus;
  error?: string | null;
};

const STATUS = new Set<ImportJobStatus>(["preview", "draft", "published", "cancelled", "failed"]);
const MAX_TEXT = 80;
const MAX_LIST = 40;
const MAX_JOBS = 200;

let tableReady: Promise<void> | null = null;

function ensureTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await ensureSchema();
      const s = sql();
      await s`
        CREATE TABLE IF NOT EXISTS profile_import_jobs (
          id TEXT PRIMARY KEY,
          status TEXT NOT NULL DEFAULT 'preview'
            CHECK (status IN ('preview', 'draft', 'published', 'cancelled', 'failed')),
          operator_id BIGINT NOT NULL,
          profile_id UUID,
          source_key TEXT,
          source_label TEXT,
          name TEXT,
          city_slug TEXT,
          recognized TEXT[] NOT NULL DEFAULT '{}',
          missing TEXT[] NOT NULL DEFAULT '{}',
          warnings TEXT[] NOT NULL DEFAULT '{}',
          skipped_media INTEGER NOT NULL DEFAULT 0,
          error TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          completed_at TIMESTAMPTZ
        )`;
      await s`CREATE INDEX IF NOT EXISTS profile_import_jobs_status_updated_idx
        ON profile_import_jobs (status, updated_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS profile_import_jobs_source_key_idx
        ON profile_import_jobs (source_key) WHERE source_key IS NOT NULL`;
    })().catch((error) => {
      tableReady = null;
      throw error;
    });
  }
  return tableReady;
}

function boundedList(values: readonly string[] | undefined): string[] {
  return [
    ...new Set((values ?? []).map((value) => value.trim().slice(0, MAX_TEXT)).filter(Boolean)),
  ].slice(0, MAX_LIST);
}

function boundedText(value: string | null | undefined): string | null {
  const text = value?.trim().slice(0, MAX_TEXT) ?? "";
  return text || null;
}

/** Keep DB/runtime values safe for the admin view and tests. */
export function normalizeImportJobStatus(value: unknown): ImportJobStatus {
  return typeof value === "string" && STATUS.has(value as ImportJobStatus)
    ? (value as ImportJobStatus)
    : "failed";
}

/** State-machine guard: completed imports are immutable audit facts. */
export function canTransitionImportJob(from: ImportJobStatus, to: ImportJobStatus): boolean {
  if (from === to) return true;
  if (from === "published" || from === "cancelled") return false;
  if (from === "failed") return to === "preview";
  if (from === "preview") return ["draft", "published", "cancelled", "failed"].includes(to);
  return ["published", "cancelled", "failed"].includes(to);
}

function mapRow(row: Record<string, unknown>): ImportJobSnapshot {
  return {
    id: String(row.id),
    status: normalizeImportJobStatus(row.status),
    operatorId: Number(row.operator_id),
    profileId: row.profile_id ? String(row.profile_id) : null,
    sourceKey: row.source_key ? String(row.source_key) : null,
    sourceLabel: row.source_label ? String(row.source_label) : null,
    name: row.name ? String(row.name) : null,
    citySlug: row.city_slug ? String(row.city_slug) : null,
    recognized: Array.isArray(row.recognized) ? row.recognized.map(String) : [],
    missing: Array.isArray(row.missing) ? row.missing.map(String) : [],
    warnings: Array.isArray(row.warnings) ? row.warnings.map(String) : [],
    skippedMedia: Math.max(0, Number(row.skipped_media) || 0),
    error: row.error ? String(row.error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
  };
}

/** Insert or refresh a preview without creating a second job on a retry. */
export async function upsertImportJob(input: ImportJobInput): Promise<void> {
  if (!dbAvailable()) return;
  await ensureTable();
  const s = sql();
  await s`
    INSERT INTO profile_import_jobs
      (id, status, operator_id, profile_id, source_key, source_label, name, city_slug,
       recognized, missing, warnings, skipped_media, error, updated_at)
    VALUES
      (${input.id}, ${input.status ?? "preview"}, ${input.operatorId}, ${input.profileId ?? null},
       ${boundedText(input.sourceKey)}, ${boundedText(input.sourceLabel)}, ${boundedText(input.name)},
       ${boundedText(input.citySlug)}, ${s.array(boundedList(input.recognized))}::text[],
       ${s.array(boundedList(input.missing))}::text[], ${s.array(boundedList(input.warnings))}::text[],
       ${Math.max(0, Math.min(100, Math.trunc(input.skippedMedia ?? 0)))},
       ${boundedText(input.error)}, now())
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      profile_id = COALESCE(EXCLUDED.profile_id, profile_import_jobs.profile_id),
      source_key = COALESCE(EXCLUDED.source_key, profile_import_jobs.source_key),
      source_label = COALESCE(EXCLUDED.source_label, profile_import_jobs.source_label),
      name = EXCLUDED.name,
      city_slug = EXCLUDED.city_slug,
      recognized = EXCLUDED.recognized,
      missing = EXCLUDED.missing,
      warnings = EXCLUDED.warnings,
      skipped_media = EXCLUDED.skipped_media,
      error = EXCLUDED.error,
      updated_at = now()`;
}

export async function updateImportJob(
  id: string,
  patch: Pick<ImportJobInput, "status" | "profileId" | "error">,
): Promise<void> {
  if (!dbAvailable()) return;
  await ensureTable();
  const status = patch.status ?? "preview";
  const s = sql();
  const [current] = await s<{ status: string }[]>`
    SELECT status FROM profile_import_jobs WHERE id = ${id} LIMIT 1`;
  if (current && !canTransitionImportJob(normalizeImportJobStatus(current.status), status)) return;
  const completed = ["published", "cancelled", "failed"].includes(status);
  await s`
    UPDATE profile_import_jobs
    SET status = ${status}, profile_id = COALESCE(${patch.profileId ?? null}, profile_id),
        error = ${boundedText(patch.error)}, updated_at = now(),
        completed_at = CASE WHEN ${completed} THEN COALESCE(completed_at, now()) ELSE NULL END
    WHERE id = ${id}`;
}

export async function listImportJobs(
  options: {
    status?: ImportJobStatus;
    limit?: number;
  } = {},
): Promise<ImportJobSnapshot[]> {
  if (!dbAvailable()) return [];
  await ensureTable();
  const limit = Math.max(1, Math.min(MAX_JOBS, Math.trunc(options.limit ?? 80)));
  const s = sql();
  const rows = options.status
    ? await s<Record<string, unknown>[]>`
        SELECT id, status, operator_id, profile_id, source_key, source_label, name, city_slug,
               recognized, missing, warnings, skipped_media, error, created_at, updated_at, completed_at
        FROM profile_import_jobs WHERE status = ${options.status}
        ORDER BY updated_at DESC LIMIT ${limit}`
    : await s<Record<string, unknown>[]>`
        SELECT id, status, operator_id, profile_id, source_key, source_label, name, city_slug,
               recognized, missing, warnings, skipped_media, error, created_at, updated_at, completed_at
        FROM profile_import_jobs ORDER BY updated_at DESC LIMIT ${limit}`;
  return rows.map(mapRow);
}
