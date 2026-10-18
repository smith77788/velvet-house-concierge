import crypto from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { dbAvailable, ensureSchema, sql } from "./db";
import {
  validateStateWorkAction,
  type DerivedWorkAction,
  type StateDerivedWorkPlan,
  type WorkActionCode,
  type WorkActionOwner,
  type WorkPermission,
} from "./state-derived-work-kernel";

/**
 * Durable operational bridge for the state-derived work kernel.
 *
 * The kernel answers "what is safe to do?" This ledger answers "who owns the
 * work, is it leased, was it completed, and can a retry recover it?" It stores
 * only case/action metadata and token digests; client text, profile data and
 * raw consent material never enter the ledger.
 */

export const CASE_WORK_LEDGER_POLICY_VERSION = "case-work-ledger-1";
export const DEFAULT_CASE_WORK_LEASE_MS = 5 * 60 * 1_000;
export const MAX_CASE_WORK_LEASE_MS = 15 * 60 * 1_000;
export const DEFAULT_CASE_WORK_QUEUE_LIMIT = 50;
export const MAX_CASE_WORK_QUEUE_LIMIT = 100;

export const CASE_WORK_STATUSES = [
  "queued",
  "leased",
  "completed",
  "cancelled",
  "expired",
] as const;
export type CaseWorkStatus = (typeof CASE_WORK_STATUSES)[number];

export const CASE_WORK_EVENT_KINDS = [
  "projected",
  "claimed",
  "completed",
  "released",
  "expired",
  "cancelled",
] as const;
export type CaseWorkEventKind = (typeof CASE_WORK_EVENT_KINDS)[number];

export type CaseWorkActor = {
  id: string;
  role: WorkActionOwner;
  /** Effective permissions must come from the existing auth boundary. */
  permissions?: readonly WorkPermission[];
};

export type CaseWorkReleaseReason =
  "retryable_error" | "stale_case" | "not_completed" | "operator_cancelled";

type StoredCaseWorkItem = {
  id: string;
  projectionKey: string;
  caseId: string;
  caseVersion: number;
  actionCode: WorkActionCode;
  owner: WorkActionOwner;
  requiredPermission: WorkPermission;
  policyVersion: string;
  actionTokenHash: string;
  actionExpiresAt: string;
  guestActorId: string | null;
  status: CaseWorkStatus;
  leaseOwner: string | null;
  leaseRole: WorkActionOwner | null;
  leaseUntil: string | null;
  attempts: number;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A client/manager-safe projection; token hashes and actor bindings stay private. */
export type CaseWorkItem = Omit<StoredCaseWorkItem, "actionTokenHash" | "guestActorId"> & {
  guestBound: boolean;
};

export type CaseWorkEvent = {
  itemId: string;
  kind: CaseWorkEventKind;
  actorId: string;
  actorRole: WorkActionOwner;
  idempotencyKey: string;
  reason: CaseWorkReleaseReason | null;
  metadata: Readonly<Record<string, unknown>>;
  createdAt: string;
};

export type CaseWorkMetrics = {
  projected: number;
  claimed: number;
  completed: number;
  released: number;
  expired: number;
  cancelled: number;
  completionRate: number;
  recoveryRate: number;
  averageQueueWaitMs: number | null;
  p95QueueWaitMs: number | null;
};

export type CaseWorkProjectionInput = {
  plan: StateDerivedWorkPlan;
  /** Required for guest-owned actions; prevents cross-client execution. */
  guestActorId?: string | null;
  now?: Date;
};

export type CaseWorkProjection = {
  projectionKey: string;
  caseId: string;
  caseVersion: number;
  actionCode: WorkActionCode;
  owner: WorkActionOwner;
  requiredPermission: WorkPermission;
  policyVersion: string;
  actionTokenHash: string;
  actionExpiresAt: string;
  guestActorId: string | null;
};

export type CaseWorkMutationResult = {
  item: CaseWorkItem;
  replayed: boolean;
};

export type CaseWorkAuthorization =
  | { ok: true }
  | {
      ok: false;
      reason: "ACTOR_INVALID" | "OWNER_MISMATCH" | "GUEST_BINDING_MISMATCH" | "PERMISSION_REQUIRED";
    };

export type CaseWorkExecutionValidation =
  | { ok: true; action: DerivedWorkAction }
  | {
      ok: false;
      reason: "STALE_CASE" | "ACTION_NOT_FOUND" | "ACTION_BLOCKED" | "TOKEN_MISMATCH" | "EXPIRED";
    };

export type CaseWorkErrorCode =
  | "DATABASE_UNAVAILABLE"
  | "INVALID_CASE_ID"
  | "INVALID_CASE_VERSION"
  | "INVALID_POLICY_VERSION"
  | "INVALID_ACTION_EXPIRY"
  | "ACTION_NOT_AVAILABLE"
  | "ACTION_EXPIRED"
  | "GUEST_BINDING_REQUIRED"
  | "INVALID_TOKEN"
  | "INVALID_IDEMPOTENCY_KEY"
  | "INVALID_ITEM_ID"
  | "INVALID_LEASE"
  | "INVALID_LIMIT"
  | "PROJECTION_CONFLICT"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "STALE_CASE"
  | "ACTION_NOT_FOUND"
  | "ACTION_BLOCKED"
  | "TOKEN_MISMATCH"
  | "LEASE_HELD"
  | "LEASE_EXPIRED"
  | "NOT_LEASE_OWNER"
  | "NOT_LEASED"
  | "ALREADY_COMPLETED"
  | "CANCELLED"
  | "INVALID_TRANSITION"
  | "IDEMPOTENCY_CONFLICT";

export class CaseWorkLedgerError extends Error {
  constructor(public readonly code: CaseWorkErrorCode) {
    super(code);
    this.name = "CaseWorkLedgerError";
  }
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function requiredText(value: unknown, code: CaseWorkErrorCode, max = 200): string {
  if (typeof value !== "string") throw new CaseWorkLedgerError(code);
  const normalized = value.trim();
  if (!normalized || normalized.length > max) throw new CaseWorkLedgerError(code);
  return normalized;
}

function dateIso(value: Date | string | null, code: CaseWorkErrorCode): string {
  const parsed = value instanceof Date ? value : new Date(value ?? "invalid");
  if (!Number.isFinite(parsed.getTime())) throw new CaseWorkLedgerError(code);
  return parsed.toISOString();
}

function optionalDateIso(value: Date | string | null): string | null {
  if (value === null) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function normalizeActor(actor: CaseWorkActor): CaseWorkActor {
  const id = requiredText(actor.id, "FORBIDDEN", 120);
  if (!(["guest", "manager", "system"] as readonly string[]).includes(actor.role)) {
    throw new CaseWorkLedgerError("FORBIDDEN");
  }
  return {
    id,
    role: actor.role,
    permissions: actor.permissions ? [...new Set(actor.permissions)] : [],
  };
}

function normalizeItemId(itemId: string): string {
  const id = requiredText(itemId, "INVALID_ITEM_ID", 80);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new CaseWorkLedgerError("INVALID_ITEM_ID");
  }
  return id;
}

function normalizeIdempotencyKey(value: string): string {
  return requiredText(value, "INVALID_IDEMPOTENCY_KEY", 200);
}

function normalizeLeaseMs(value: number | undefined): number {
  const leaseMs = value ?? DEFAULT_CASE_WORK_LEASE_MS;
  if (!Number.isInteger(leaseMs) || leaseMs < 1_000 || leaseMs > MAX_CASE_WORK_LEASE_MS) {
    throw new CaseWorkLedgerError("INVALID_LEASE");
  }
  return leaseMs;
}

function normalizeLimit(value: number | undefined): number {
  const limit = value ?? DEFAULT_CASE_WORK_QUEUE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CASE_WORK_QUEUE_LIMIT) {
    throw new CaseWorkLedgerError("INVALID_LIMIT");
  }
  return limit;
}

function actorForAudit(actor: CaseWorkActor): CaseWorkActor {
  return normalizeActor(actor);
}

/** Digest a one-time action token before it reaches durable storage. */
export function caseWorkTokenHash(token: string): string {
  const normalized = requiredText(token, "INVALID_TOKEN", 240);
  return sha256(normalized);
}

/** The state machine is intentionally small and terminal states cannot reopen. */
export function canTransitionCaseWorkStatus(from: CaseWorkStatus, to: CaseWorkStatus): boolean {
  const transitions: Record<CaseWorkStatus, readonly CaseWorkStatus[]> = {
    queued: ["leased", "cancelled", "expired"],
    leased: ["queued", "completed", "cancelled", "expired"],
    completed: [],
    cancelled: [],
    expired: [],
  };
  return transitions[from]?.includes(to) ?? false;
}

export function assertCaseWorkTransition(from: CaseWorkStatus, to: CaseWorkStatus): void {
  if (!canTransitionCaseWorkStatus(from, to)) {
    throw new CaseWorkLedgerError("INVALID_TRANSITION");
  }
}

/**
 * Role and actor binding are checked before any row lock is mutated. A guest
 * can only execute their own guest-owned action; a manager needs the exact
 * effective permission required by the kernel; system is internal recovery.
 */
export function authorizeCaseWorkActor(
  item: Pick<StoredCaseWorkItem, "owner" | "requiredPermission" | "guestActorId">,
  rawActor: CaseWorkActor,
): CaseWorkAuthorization {
  let actor: CaseWorkActor;
  try {
    actor = normalizeActor(rawActor);
  } catch {
    return { ok: false, reason: "ACTOR_INVALID" };
  }
  if (actor.role === "system") return { ok: true };
  if (actor.role !== item.owner) return { ok: false, reason: "OWNER_MISMATCH" };
  if (actor.role === "guest") {
    return actor.id === item.guestActorId
      ? { ok: true }
      : { ok: false, reason: "GUEST_BINDING_MISMATCH" };
  }
  if (
    item.requiredPermission !== "none" &&
    !(actor.permissions ?? []).includes(item.requiredPermission)
  ) {
    return { ok: false, reason: "PERMISSION_REQUIRED" };
  }
  return { ok: true };
}

/** Validate a current server plan against the persisted case/version/token. */
export function validateCaseWorkExecution(
  item: Pick<
    StoredCaseWorkItem,
    "caseId" | "caseVersion" | "actionCode" | "policyVersion" | "actionTokenHash"
  >,
  plan: StateDerivedWorkPlan,
  actionToken: string,
  now = new Date(),
): CaseWorkExecutionValidation {
  if (plan.caseId !== item.caseId || plan.caseVersion !== item.caseVersion) {
    return { ok: false, reason: "STALE_CASE" };
  }
  if (plan.policyVersion !== item.policyVersion) {
    return { ok: false, reason: "STALE_CASE" };
  }
  let tokenHash: string;
  try {
    tokenHash = caseWorkTokenHash(actionToken);
  } catch {
    return { ok: false, reason: "TOKEN_MISMATCH" };
  }
  if (tokenHash !== item.actionTokenHash) return { ok: false, reason: "TOKEN_MISMATCH" };
  return validateStateWorkAction(
    plan,
    {
      actionCode: item.actionCode,
      actionToken: actionToken.trim(),
      expectedCaseVersion: item.caseVersion,
    },
    now,
  );
}

type CaseWorkValidationFailure = Extract<CaseWorkExecutionValidation, { ok: false }>;

function mapValidationError(reason: CaseWorkValidationFailure["reason"]): CaseWorkErrorCode {
  return reason === "EXPIRED" ? "ACTION_EXPIRED" : reason;
}

/** Build a safe, versioned projection from an already server-derived work plan. */
export function buildCaseWorkProjection(input: CaseWorkProjectionInput): CaseWorkProjection {
  const caseId = requiredText(input.plan.caseId, "INVALID_CASE_ID", 160);
  if (!Number.isInteger(input.plan.caseVersion) || input.plan.caseVersion < 1) {
    throw new CaseWorkLedgerError("INVALID_CASE_VERSION");
  }
  const policyVersion = requiredText(
    input.plan.policyVersion || CASE_WORK_LEDGER_POLICY_VERSION,
    "INVALID_POLICY_VERSION",
    80,
  );
  const action = input.plan.primary;
  if (action.status !== "available" || !action.actionToken) {
    throw new CaseWorkLedgerError("ACTION_NOT_AVAILABLE");
  }
  const actionExpiresAt = dateIso(action.expiresAt, "INVALID_ACTION_EXPIRY");
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) throw new CaseWorkLedgerError("INVALID_ACTION_EXPIRY");
  if (Date.parse(actionExpiresAt) <= now.getTime()) {
    throw new CaseWorkLedgerError("ACTION_EXPIRED");
  }
  const guestActorId = input.guestActorId
    ? requiredText(input.guestActorId, "FORBIDDEN", 120)
    : null;
  if (action.owner === "guest" && !guestActorId) {
    throw new CaseWorkLedgerError("GUEST_BINDING_REQUIRED");
  }
  const actionTokenHash = caseWorkTokenHash(action.actionToken);
  const projectionKey = `cw_${sha256(
    [caseId, input.plan.caseVersion, policyVersion, action.code, actionTokenHash].join("|"),
  ).slice(0, 48)}`;
  return {
    projectionKey,
    caseId,
    caseVersion: input.plan.caseVersion,
    actionCode: action.code,
    owner: action.owner,
    requiredPermission: action.requiredPermission,
    policyVersion,
    actionTokenHash,
    actionExpiresAt,
    guestActorId,
  };
}

function publicItem(item: StoredCaseWorkItem): CaseWorkItem {
  const { actionTokenHash: _tokenHash, guestActorId, ...rest } = item;
  return { ...rest, guestBound: Boolean(guestActorId) };
}

function metricNumber(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

/** Pure aggregation used by the operational report and deterministic tests. */
export function summarizeCaseWorkEvents(
  events: ReadonlyArray<Pick<CaseWorkEvent, "kind" | "metadata">>,
): CaseWorkMetrics {
  const counts = {
    projected: 0,
    claimed: 0,
    completed: 0,
    released: 0,
    expired: 0,
    cancelled: 0,
  } satisfies Record<
    Exclude<
      CaseWorkEventKind,
      "projected" | "claimed" | "completed" | "released" | "expired" | "cancelled"
    >,
    never
  >;
  const waitTimes: number[] = [];
  for (const event of events) {
    if (event.kind in counts) counts[event.kind as keyof typeof counts]++;
    const wait = metricNumber(event.metadata.queueWaitMs);
    if (event.kind === "claimed" && wait !== null) waitTimes.push(wait);
  }
  waitTimes.sort((a, b) => a - b);
  const percentile = (p: number): number | null => {
    if (!waitTimes.length) return null;
    const index = Math.min(waitTimes.length - 1, Math.ceil(waitTimes.length * p) - 1);
    return waitTimes[index] ?? null;
  };
  return {
    ...counts,
    completionRate: counts.claimed ? counts.completed / counts.claimed : 0,
    recoveryRate: counts.claimed ? counts.expired / counts.claimed : 0,
    averageQueueWaitMs: waitTimes.length
      ? waitTimes.reduce((total, value) => total + value, 0) / waitTimes.length
      : null,
    p95QueueWaitMs: percentile(0.95),
  };
}

let schemaReady: Promise<void> | null = null;

/** Runtime-idempotent DDL; no migration or package change is required. */
export function ensureCaseWorkLedgerSchema(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  schemaReady ??= (async () => {
    await ensureSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS case_work_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        projection_key TEXT NOT NULL UNIQUE,
        case_id TEXT NOT NULL,
        case_version INT NOT NULL CHECK (case_version > 0),
        action_code TEXT NOT NULL,
        owner TEXT NOT NULL CHECK (owner IN ('guest', 'manager', 'system')),
        required_permission TEXT NOT NULL CHECK (required_permission IN ('none', 'request_room', 'moderation', 'payments')),
        policy_version TEXT NOT NULL,
        action_token_hash TEXT NOT NULL,
        action_expires_at TIMESTAMPTZ NOT NULL,
        guest_actor_id TEXT,
        status TEXT NOT NULL DEFAULT 'queued'
          CHECK (status IN ('queued', 'leased', 'completed', 'cancelled', 'expired')),
        lease_owner TEXT,
        lease_role TEXT CHECK (lease_role IS NULL OR lease_role IN ('guest', 'manager', 'system')),
        lease_until TIMESTAMPTZ,
        attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`
      CREATE TABLE IF NOT EXISTS case_work_events (
        id BIGSERIAL PRIMARY KEY,
        work_item_id UUID NOT NULL REFERENCES case_work_items(id) ON DELETE CASCADE,
        event TEXT NOT NULL CHECK (event IN ('projected', 'claimed', 'completed', 'released', 'expired', 'cancelled')),
        actor_id TEXT NOT NULL,
        actor_role TEXT NOT NULL CHECK (actor_role IN ('guest', 'manager', 'system')),
        idempotency_key TEXT NOT NULL,
        reason TEXT,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (work_item_id, idempotency_key)
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_case_work_queue ON case_work_items(status, action_expires_at, created_at)`;
    await s`CREATE INDEX IF NOT EXISTS idx_case_work_case ON case_work_items(case_id, case_version DESC)`;
    await s`CREATE INDEX IF NOT EXISTS idx_case_work_events_item ON case_work_events(work_item_id, created_at DESC)`;
    await s`CREATE INDEX IF NOT EXISTS idx_case_work_events_created ON case_work_events(created_at DESC)`;
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

function requireDatabase(): ReturnType<typeof sql> {
  if (!dbAvailable()) throw new CaseWorkLedgerError("DATABASE_UNAVAILABLE");
  return sql();
}

type CaseWorkRow = {
  id: string;
  projectionKey: string;
  caseId: string;
  caseVersion: number;
  actionCode: WorkActionCode;
  owner: WorkActionOwner;
  requiredPermission: WorkPermission;
  policyVersion: string;
  actionTokenHash: string;
  actionExpiresAt: Date | string;
  guestActorId: string | null;
  status: CaseWorkStatus;
  leaseOwner: string | null;
  leaseRole: WorkActionOwner | null;
  leaseUntil: Date | string | null;
  attempts: number;
  completedAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
};

const ITEM_COLUMNS = `
  id::text AS "id", projection_key AS "projectionKey", case_id AS "caseId",
  case_version AS "caseVersion", action_code AS "actionCode", owner,
  required_permission AS "requiredPermission", policy_version AS "policyVersion",
  action_token_hash AS "actionTokenHash", action_expires_at AS "actionExpiresAt",
  guest_actor_id AS "guestActorId", status, lease_owner AS "leaseOwner",
  lease_role AS "leaseRole", lease_until AS "leaseUntil", attempts,
  completed_at AS "completedAt", created_at AS "createdAt", updated_at AS "updatedAt"
`;

function mapRow(row: CaseWorkRow): StoredCaseWorkItem {
  return {
    id: row.id,
    projectionKey: row.projectionKey,
    caseId: row.caseId,
    caseVersion: Number(row.caseVersion),
    actionCode: row.actionCode,
    owner: row.owner,
    requiredPermission: row.requiredPermission,
    policyVersion: row.policyVersion,
    actionTokenHash: row.actionTokenHash,
    actionExpiresAt: dateIso(row.actionExpiresAt, "INVALID_ACTION_EXPIRY"),
    guestActorId: row.guestActorId,
    status: row.status,
    leaseOwner: row.leaseOwner,
    leaseRole: row.leaseRole,
    leaseUntil: optionalDateIso(row.leaseUntil),
    attempts: Number(row.attempts),
    completedAt: optionalDateIso(row.completedAt),
    createdAt: dateIso(row.createdAt, "INVALID_ACTION_EXPIRY"),
    updatedAt: dateIso(row.updatedAt, "INVALID_ACTION_EXPIRY"),
  };
}

type DbExecutor = Sql | TransactionSql;

async function appendEvent(
  tx: DbExecutor,
  itemId: string,
  event: {
    kind: CaseWorkEventKind;
    actor: CaseWorkActor;
    idempotencyKey: string;
    reason?: CaseWorkReleaseReason | null;
    metadata?: Readonly<Record<string, unknown>>;
  },
): Promise<boolean> {
  const actor = actorForAudit(event.actor);
  const idempotencyKey = normalizeIdempotencyKey(event.idempotencyKey);
  const [inserted] = await tx<{ id: string }[]>`
    INSERT INTO case_work_events
      (work_item_id, event, actor_id, actor_role, idempotency_key, reason, metadata)
    VALUES (
      ${itemId}::uuid, ${event.kind}, ${actor.id}, ${actor.role}, ${idempotencyKey},
      ${event.reason ?? null}, ${sql().json((event.metadata ?? {}) as never)}::jsonb
    )
    ON CONFLICT (work_item_id, idempotency_key) DO NOTHING
    RETURNING id`;
  if (inserted) return false;
  const [existing] = await tx<
    { event: CaseWorkEventKind; actor_id: string; actor_role: WorkActionOwner }[]
  >`
    SELECT event, actor_id, actor_role FROM case_work_events
    WHERE work_item_id = ${itemId}::uuid AND idempotency_key = ${idempotencyKey}`;
  if (
    !existing ||
    existing.event !== event.kind ||
    existing.actor_id !== actor.id ||
    existing.actor_role !== actor.role
  ) {
    throw new CaseWorkLedgerError("IDEMPOTENCY_CONFLICT");
  }
  return true;
}

async function readItem(
  executor: DbExecutor,
  itemId: string,
  forUpdate = false,
): Promise<StoredCaseWorkItem | null> {
  const rows = forUpdate
    ? await executor<
        CaseWorkRow[]
      >`SELECT ${executor.unsafe(ITEM_COLUMNS)} FROM case_work_items WHERE id = ${itemId}::uuid FOR UPDATE`
    : await executor<
        CaseWorkRow[]
      >`SELECT ${executor.unsafe(ITEM_COLUMNS)} FROM case_work_items WHERE id = ${itemId}::uuid`;
  return rows[0] ? mapRow(rows[0]) : null;
}

function authorizationError(): never {
  throw new CaseWorkLedgerError("FORBIDDEN");
}

export async function projectCaseWork(
  input: CaseWorkProjectionInput,
): Promise<CaseWorkMutationResult> {
  const projection = buildCaseWorkProjection(input);
  const s = requireDatabase();
  await ensureCaseWorkLedgerSchema();
  return await s.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`case-work:${projection.projectionKey}`}, 0))`;
    const rows = await tx<
      CaseWorkRow[]
    >`SELECT ${tx.unsafe(ITEM_COLUMNS)} FROM case_work_items WHERE projection_key = ${projection.projectionKey} FOR UPDATE`;
    const current = rows[0] ? mapRow(rows[0]) : null;
    if (current) {
      if (
        current.actionTokenHash !== projection.actionTokenHash ||
        current.guestActorId !== projection.guestActorId ||
        current.caseVersion !== projection.caseVersion
      ) {
        throw new CaseWorkLedgerError("PROJECTION_CONFLICT");
      }
      return { item: publicItem(current), replayed: true };
    }
    const [createdRow] = await tx<CaseWorkRow[]>`
      INSERT INTO case_work_items
        (projection_key, case_id, case_version, action_code, owner, required_permission,
         policy_version, action_token_hash, action_expires_at, guest_actor_id)
      VALUES (
        ${projection.projectionKey}, ${projection.caseId}, ${projection.caseVersion},
        ${projection.actionCode}, ${projection.owner}, ${projection.requiredPermission},
        ${projection.policyVersion}, ${projection.actionTokenHash},
        ${projection.actionExpiresAt}::timestamptz, ${projection.guestActorId}
      )
      RETURNING ${tx.unsafe(ITEM_COLUMNS)}
    `;
    if (!createdRow) throw new CaseWorkLedgerError("PROJECTION_CONFLICT");
    const created = mapRow(createdRow);
    await appendEvent(tx, created.id, {
      kind: "projected",
      actor: { id: "case-work-kernel", role: "system" },
      idempotencyKey: projection.projectionKey,
      metadata: {
        caseVersion: projection.caseVersion,
        actionCode: projection.actionCode,
        policyVersion: projection.policyVersion,
      },
    });
    return { item: publicItem(created), replayed: false };
  });
}

export async function getCaseWorkItem(
  itemId: string,
  rawActor: CaseWorkActor,
): Promise<CaseWorkItem | null> {
  const id = normalizeItemId(itemId);
  const s = requireDatabase();
  await ensureCaseWorkLedgerSchema();
  const item = await readItem(s, id);
  if (!item) return null;
  if (!authorizeCaseWorkActor(item, rawActor).ok) authorizationError();
  return publicItem(item);
}

export async function listCaseWorkQueue(
  rawActor: CaseWorkActor,
  rawLimit?: number,
): Promise<CaseWorkItem[]> {
  const actor = normalizeActor(rawActor);
  if (actor.role !== "manager" && actor.role !== "system") authorizationError();
  const limit = normalizeLimit(rawLimit);
  const s = requireDatabase();
  await ensureCaseWorkLedgerSchema();
  const rows = await s<CaseWorkRow[]>`
    SELECT ${s.unsafe(ITEM_COLUMNS)} FROM case_work_items
    WHERE status = 'queued'
      AND action_expires_at > now()
      AND (${actor.role === "system" ? s`true` : s`owner = 'manager'`})
    ORDER BY created_at ASC
    LIMIT ${limit}
  `;
  return rows
    .map(mapRow)
    .filter((item) => authorizeCaseWorkActor(item, actor).ok)
    .map(publicItem);
}

function existingEventQuery(
  tx: DbExecutor,
  itemId: string,
  idempotencyKey: string,
): Promise<Array<{ event: CaseWorkEventKind; actor_id: string; actor_role: WorkActionOwner }>> {
  return tx`
    SELECT event, actor_id, actor_role FROM case_work_events
    WHERE work_item_id = ${itemId}::uuid AND idempotency_key = ${idempotencyKey}
  `;
}

function ensureEventReplay(
  event: { event: CaseWorkEventKind; actor_id: string; actor_role: WorkActionOwner } | undefined,
  expected: CaseWorkEventKind,
  actor: CaseWorkActor,
): boolean {
  if (!event) return false;
  const normalized = actorForAudit(actor);
  if (
    event.event !== expected ||
    event.actor_id !== normalized.id ||
    event.actor_role !== normalized.role
  ) {
    throw new CaseWorkLedgerError("IDEMPOTENCY_CONFLICT");
  }
  return true;
}

function requireExecution(
  item: StoredCaseWorkItem,
  plan: StateDerivedWorkPlan,
  actionToken: string,
  now: Date,
): void {
  const validation = validateCaseWorkExecution(item, plan, actionToken, now);
  if (!validation.ok) throw new CaseWorkLedgerError(mapValidationError(validation.reason));
}

export async function claimCaseWork(input: {
  itemId: string;
  actor: CaseWorkActor;
  actionToken: string;
  currentPlan: StateDerivedWorkPlan;
  idempotencyKey: string;
  leaseMs?: number;
  now?: Date;
}): Promise<CaseWorkMutationResult> {
  const itemId = normalizeItemId(input.itemId);
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const actor = normalizeActor(input.actor);
  const leaseMs = normalizeLeaseMs(input.leaseMs);
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) throw new CaseWorkLedgerError("INVALID_LEASE");
  const s = requireDatabase();
  await ensureCaseWorkLedgerSchema();
  return await s.begin(async (tx) => {
    const [event] = await existingEventQuery(tx, itemId, idempotencyKey);
    if (ensureEventReplay(event, "claimed", actor)) {
      const replay = await readItem(tx, itemId);
      if (!replay) throw new CaseWorkLedgerError("NOT_FOUND");
      return { item: publicItem(replay), replayed: true };
    }
    const item = await readItem(tx, itemId, true);
    if (!item) throw new CaseWorkLedgerError("NOT_FOUND");
    if (!authorizeCaseWorkActor(item, actor).ok) authorizationError();
    if (item.status === "completed") throw new CaseWorkLedgerError("ALREADY_COMPLETED");
    if (item.status === "cancelled") throw new CaseWorkLedgerError("CANCELLED");
    if (item.status === "expired") throw new CaseWorkLedgerError("ACTION_EXPIRED");
    const leaseUntil = item.leaseUntil ? Date.parse(item.leaseUntil) : 0;
    if (item.status === "leased" && leaseUntil > now.getTime()) {
      throw new CaseWorkLedgerError("LEASE_HELD");
    }
    requireExecution(item, input.currentPlan, input.actionToken, now);
    const recovered = item.status === "leased";
    if (recovered && item.leaseUntil) {
      await appendEvent(tx, item.id, {
        kind: "expired",
        actor: { id: "case-work-recovery", role: "system" },
        idempotencyKey: `expiry:${item.id}:${item.leaseUntil}`,
        metadata: { attempts: item.attempts },
      });
    }
    const attempts = item.attempts + 1;
    const [leasedRow] = await tx<CaseWorkRow[]>`
      UPDATE case_work_items
      SET status = 'leased', lease_owner = ${actor.id}, lease_role = ${actor.role},
          lease_until = ${new Date(now.getTime() + leaseMs)}, attempts = ${attempts},
          updated_at = ${now}
      WHERE id = ${item.id}::uuid
      RETURNING ${tx.unsafe(ITEM_COLUMNS)}
    `;
    if (!leasedRow) throw new CaseWorkLedgerError("NOT_FOUND");
    const leased = mapRow(leasedRow);
    await appendEvent(tx, item.id, {
      kind: "claimed",
      actor,
      idempotencyKey,
      metadata: {
        caseVersion: item.caseVersion,
        actionCode: item.actionCode,
        attempt: attempts,
        recoveredExpiredLease: recovered,
        queueWaitMs: Math.max(0, now.getTime() - Date.parse(item.createdAt)),
      },
    });
    return { item: publicItem(leased), replayed: false };
  });
}

export async function completeCaseWork(input: {
  itemId: string;
  actor: CaseWorkActor;
  actionToken: string;
  currentPlan: StateDerivedWorkPlan;
  idempotencyKey: string;
  now?: Date;
}): Promise<CaseWorkMutationResult> {
  const itemId = normalizeItemId(input.itemId);
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const actor = normalizeActor(input.actor);
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) throw new CaseWorkLedgerError("INVALID_LEASE");
  const s = requireDatabase();
  await ensureCaseWorkLedgerSchema();
  return await s.begin(async (tx) => {
    const [event] = await existingEventQuery(tx, itemId, idempotencyKey);
    if (ensureEventReplay(event, "completed", actor)) {
      const replay = await readItem(tx, itemId);
      if (!replay) throw new CaseWorkLedgerError("NOT_FOUND");
      return { item: publicItem(replay), replayed: true };
    }
    const item = await readItem(tx, itemId, true);
    if (!item) throw new CaseWorkLedgerError("NOT_FOUND");
    if (!authorizeCaseWorkActor(item, actor).ok) authorizationError();
    if (item.status === "completed") throw new CaseWorkLedgerError("ALREADY_COMPLETED");
    if (item.status === "cancelled") throw new CaseWorkLedgerError("CANCELLED");
    if (item.status === "expired") throw new CaseWorkLedgerError("ACTION_EXPIRED");
    if (item.status !== "leased") throw new CaseWorkLedgerError("NOT_LEASED");
    if (actor.role !== "system" && item.leaseOwner !== actor.id) {
      throw new CaseWorkLedgerError("NOT_LEASE_OWNER");
    }
    if (!item.leaseUntil || Date.parse(item.leaseUntil) <= now.getTime()) {
      throw new CaseWorkLedgerError("LEASE_EXPIRED");
    }
    requireExecution(item, input.currentPlan, input.actionToken, now);
    const [completedRow] = await tx<CaseWorkRow[]>`
      UPDATE case_work_items
      SET status = 'completed', lease_owner = NULL, lease_role = NULL, lease_until = NULL,
          completed_at = ${now}, updated_at = ${now}
      WHERE id = ${item.id}::uuid
      RETURNING ${tx.unsafe(ITEM_COLUMNS)}
    `;
    if (!completedRow) throw new CaseWorkLedgerError("NOT_FOUND");
    const completed = mapRow(completedRow);
    await appendEvent(tx, item.id, {
      kind: "completed",
      actor,
      idempotencyKey,
      metadata: { caseVersion: item.caseVersion, actionCode: item.actionCode },
    });
    return { item: publicItem(completed), replayed: false };
  });
}

export async function releaseCaseWork(input: {
  itemId: string;
  actor: CaseWorkActor;
  idempotencyKey: string;
  reason: CaseWorkReleaseReason;
  now?: Date;
}): Promise<CaseWorkMutationResult> {
  const itemId = normalizeItemId(input.itemId);
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const actor = normalizeActor(input.actor);
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) throw new CaseWorkLedgerError("INVALID_LEASE");
  const s = requireDatabase();
  await ensureCaseWorkLedgerSchema();
  return await s.begin(async (tx) => {
    const [event] = await existingEventQuery(tx, itemId, idempotencyKey);
    const eventKind = input.reason === "operator_cancelled" ? "cancelled" : "released";
    if (ensureEventReplay(event, eventKind, actor)) {
      const replay = await readItem(tx, itemId);
      if (!replay) throw new CaseWorkLedgerError("NOT_FOUND");
      return { item: publicItem(replay), replayed: true };
    }
    const item = await readItem(tx, itemId, true);
    if (!item) throw new CaseWorkLedgerError("NOT_FOUND");
    if (!authorizeCaseWorkActor(item, actor).ok) authorizationError();
    if (item.status === "completed") throw new CaseWorkLedgerError("ALREADY_COMPLETED");
    if (item.status === "cancelled") throw new CaseWorkLedgerError("CANCELLED");
    if (item.status === "expired") throw new CaseWorkLedgerError("ACTION_EXPIRED");
    if (item.status !== "leased") throw new CaseWorkLedgerError("NOT_LEASED");
    if (actor.role !== "system" && item.leaseOwner !== actor.id) {
      throw new CaseWorkLedgerError("NOT_LEASE_OWNER");
    }
    const nextStatus: CaseWorkStatus =
      input.reason === "operator_cancelled" ? "cancelled" : "queued";
    assertCaseWorkTransition(item.status, nextStatus);
    const [updatedRow] = await tx<CaseWorkRow[]>`
      UPDATE case_work_items
      SET status = ${nextStatus}, lease_owner = NULL, lease_role = NULL, lease_until = NULL,
          updated_at = ${now}
      WHERE id = ${item.id}::uuid
      RETURNING ${tx.unsafe(ITEM_COLUMNS)}
    `;
    if (!updatedRow) throw new CaseWorkLedgerError("NOT_FOUND");
    const updated = mapRow(updatedRow);
    await appendEvent(tx, item.id, {
      kind: eventKind,
      actor,
      idempotencyKey,
      reason: input.reason,
      metadata: { caseVersion: item.caseVersion, actionCode: item.actionCode },
    });
    return { item: publicItem(updated), replayed: false };
  });
}

/** Recover only expired leases; an expired action is terminal, never requeued. */
export async function recoverExpiredCaseWork(rawLimit?: number, now = new Date()): Promise<number> {
  const limit = normalizeLimit(rawLimit);
  if (!Number.isFinite(now.getTime())) throw new CaseWorkLedgerError("INVALID_LEASE");
  const s = requireDatabase();
  await ensureCaseWorkLedgerSchema();
  return await s.begin(async (tx) => {
    const rows = await tx<CaseWorkRow[]>`
      SELECT ${tx.unsafe(ITEM_COLUMNS)} FROM case_work_items
      WHERE (status = 'leased' AND lease_until <= ${now})
         OR (status = 'queued' AND action_expires_at <= ${now})
      ORDER BY COALESCE(lease_until, action_expires_at), created_at
      FOR UPDATE SKIP LOCKED
      LIMIT ${limit}
    `;
    let recovered = 0;
    for (const row of rows) {
      const item = mapRow(row);
      const expired = Date.parse(item.actionExpiresAt) <= now.getTime();
      const nextStatus: CaseWorkStatus = expired ? "expired" : "queued";
      assertCaseWorkTransition(item.status, nextStatus);
      const [updated] = await tx<CaseWorkRow[]>`
        UPDATE case_work_items
        SET status = ${nextStatus}, lease_owner = NULL, lease_role = NULL, lease_until = NULL,
            updated_at = ${now}
        WHERE id = ${item.id}::uuid
        RETURNING ${tx.unsafe(ITEM_COLUMNS)}
      `;
      if (!updated) continue;
      await appendEvent(tx, item.id, {
        kind: "expired",
        actor: { id: "case-work-recovery", role: "system" },
        idempotencyKey: `expiry:${item.id}:${item.leaseUntil ?? item.actionExpiresAt}`,
        metadata: { attempts: item.attempts, terminal: expired },
      });
      recovered++;
    }
    return recovered;
  });
}

export async function getCaseWorkMetrics(
  since = new Date(Date.now() - 86_400_000),
): Promise<CaseWorkMetrics> {
  if (!Number.isFinite(since.getTime())) throw new CaseWorkLedgerError("INVALID_LEASE");
  const s = requireDatabase();
  await ensureCaseWorkLedgerSchema();
  const rows = await s<{ event: CaseWorkEventKind; metadata: Record<string, unknown> }[]>`
    SELECT event, metadata FROM case_work_events WHERE created_at >= ${since}
    ORDER BY created_at ASC
  `;
  return summarizeCaseWorkEvents(rows.map((row) => ({ kind: row.event, metadata: row.metadata })));
}
