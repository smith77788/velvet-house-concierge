import crypto from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import {
  createIntentCapsule,
  intentCapsuleFingerprint,
  legacyIntentCapsuleFingerprint,
  projectIntentCapsule,
  validateIntentCapsule,
  type IntentCapsule,
  type IntentConstraints,
} from "./intent-capsule";
import { dbAvailable, ensureSchema, sql } from "./db";

/**
 * Durable, consent-aware storage for Intent Capsule.
 *
 * The domain object stays pure. This adapter stores only structured intent in
 * append-only revisions; the owner binding is stored as a digest, not as a
 * Telegram id or raw owner key. Manager access is projection-only and can
 * never mutate a capsule.
 */
export const INTENT_CAPSULE_STORE_VERSION = "intent-capsule-store.v1";

const CAPSULE_ID_RE = /^intent-[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const OPERATION_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

export type IntentCapsuleStoreErrorCode =
  | "DATABASE_UNAVAILABLE"
  | "INVALID_CAPSULE_ID"
  | "INVALID_OWNER"
  | "INVALID_OPERATION_KEY"
  | "INVALID_CAPSULE"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "CONSENT_REQUIRED"
  | "STALE_REVISION"
  | "REVOKED"
  | "IDEMPOTENCY_CONFLICT";

export class IntentCapsuleStoreError extends Error {
  constructor(public readonly code: IntentCapsuleStoreErrorCode) {
    super(code);
    this.name = "IntentCapsuleStoreError";
  }
}

export type IntentCapsuleReadActor = { kind: "owner"; ownerKey: string } | { kind: "manager" };

export type PersistedIntentCapsuleResult = {
  capsule: IntentCapsule;
  replayed: boolean;
};

type StoredPayload = Omit<IntentCapsule, "ownerKey">;

type HeadRow = {
  id: string;
  owner_digest: string;
  revision: number;
  created_at: Date | string;
  expires_at: Date | string;
  revoked_at: Date | string | null;
};

type RevisionRow = {
  capsule_id: string;
  revision: number;
  payload: unknown;
  fingerprint: string;
  operation_key: string;
  created_at: Date | string;
};

let schemaReady: Promise<void> | null = null;

function fail(code: IntentCapsuleStoreErrorCode): never {
  throw new IntentCapsuleStoreError(code);
}

function requiredOwnerKey(value: string): string {
  if (typeof value !== "string") fail("INVALID_OWNER");
  const ownerKey = value.trim();
  if (!ownerKey || ownerKey.length > 160) fail("INVALID_OWNER");
  return ownerKey;
}

function capsuleId(value: string): string {
  if (typeof value !== "string" || !CAPSULE_ID_RE.test(value.trim())) fail("INVALID_CAPSULE_ID");
  return value.trim();
}

function operationKey(value: string): string {
  if (typeof value !== "string" || !OPERATION_KEY_RE.test(value.trim()))
    fail("INVALID_OPERATION_KEY");
  return value.trim();
}

export function intentCapsuleOwnerDigest(ownerKey: string): string {
  const normalized = requiredOwnerKey(ownerKey);
  return crypto
    .createHash("sha256")
    .update(`${INTENT_CAPSULE_STORE_VERSION}:owner:${normalized}`, "utf8")
    .digest("hex");
}

/** The persisted payload deliberately omits the owner binding. */
export function intentCapsuleStoragePayload(capsule: IntentCapsule): StoredPayload {
  if (!validateIntentCapsule(capsule)) fail("INVALID_CAPSULE");
  const { ownerKey: _ownerKey, ...payload } = capsule;
  return JSON.parse(JSON.stringify(payload)) as StoredPayload;
}

function restorePayload(payload: unknown, ownerKey: string): IntentCapsule {
  // Older revisions were stored as a JSON string; parsing keeps their key
  // order, so they still match the fingerprint taken at the time.
  const value = typeof payload === "string" ? (JSON.parse(payload) as unknown) : payload;
  const restored = { ...(value as Record<string, unknown>), ownerKey } as IntentCapsule;
  if (!validateIntentCapsule(restored)) fail("INVALID_CAPSULE");
  return restored;
}

function dateValue(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function managerOwnerKey(ownerDigest: string): string {
  // Only used to validate/project a manager response. It is never returned.
  return `manager-binding:${ownerDigest}`;
}

export function ensureIntentCapsuleStoreSchema(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  if (!schemaReady) {
    const s = sql();
    schemaReady = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS intent_capsule_heads (
          id TEXT PRIMARY KEY,
          owner_digest TEXT NOT NULL,
          revision INT NOT NULL CHECK (revision > 0),
          created_at TIMESTAMPTZ NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          revoked_at TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS intent_capsule_consents (
          owner_digest TEXT PRIMARY KEY,
          consent_version TEXT NOT NULL,
          granted_at TIMESTAMPTZ NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          withdrawn_at TIMESTAMPTZ
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS intent_capsule_consent_events (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_digest TEXT NOT NULL,
          action TEXT NOT NULL CHECK (action IN ('granted', 'withdrawn')),
          consent_version TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL
        )
      `;
      await s`
        CREATE INDEX IF NOT EXISTS idx_intent_capsule_consent_events_owner
        ON intent_capsule_consent_events (owner_digest, created_at DESC)
      `;
      await s`
        CREATE TABLE IF NOT EXISTS intent_capsule_revisions (
          capsule_id TEXT NOT NULL REFERENCES intent_capsule_heads(id) ON DELETE CASCADE,
          revision INT NOT NULL CHECK (revision > 0),
          payload JSONB NOT NULL,
          fingerprint TEXT NOT NULL,
          operation_key TEXT NOT NULL,
          actor_kind TEXT NOT NULL CHECK (actor_kind IN ('owner', 'system')),
          created_at TIMESTAMPTZ NOT NULL,
          PRIMARY KEY (capsule_id, revision),
          UNIQUE (capsule_id, operation_key)
        )
      `;
      await s`
        CREATE INDEX IF NOT EXISTS idx_intent_capsule_revisions_created
        ON intent_capsule_revisions (capsule_id, created_at DESC)
      `;
      await s`
        CREATE INDEX IF NOT EXISTS idx_intent_capsule_heads_expiry
        ON intent_capsule_heads (expires_at, revoked_at)
      `;
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

function requireDatabase(): void {
  if (!dbAvailable()) fail("DATABASE_UNAVAILABLE");
}

async function hasActiveConsent(
  executor: Sql | TransactionSql,
  ownerDigest: string,
  now: Date,
): Promise<boolean> {
  const [row] = await executor<{ expires_at: Date | string; withdrawn_at: Date | string | null }[]>`
    SELECT expires_at, withdrawn_at
    FROM intent_capsule_consents
    WHERE owner_digest = ${ownerDigest}
  `;
  return !!row && row.withdrawn_at === null && new Date(row.expires_at).getTime() > now.getTime();
}

async function requireActiveConsent(
  executor: Sql | TransactionSql,
  ownerDigest: string,
  now: Date,
): Promise<void> {
  if (!(await hasActiveConsent(executor, ownerDigest, now))) fail("CONSENT_REQUIRED");
}

async function lockConsent(tx: TransactionSql, ownerDigest: string): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`intent-consent:${ownerDigest}`}, 0))`;
}

async function readHead(
  executor: Sql | TransactionSql,
  id: string,
  forUpdate = false,
): Promise<HeadRow | null> {
  const rows = forUpdate
    ? await executor<
        HeadRow[]
      >`SELECT id, owner_digest, revision, created_at, expires_at, revoked_at
        FROM intent_capsule_heads WHERE id = ${id} FOR UPDATE`
    : await executor<
        HeadRow[]
      >`SELECT id, owner_digest, revision, created_at, expires_at, revoked_at
        FROM intent_capsule_heads WHERE id = ${id}`;
  return rows[0] ?? null;
}

async function readRevision(
  executor: Sql | TransactionSql,
  id: string,
  revision: number,
): Promise<RevisionRow | null> {
  const rows = await executor<RevisionRow[]>`
    SELECT capsule_id, revision, payload, fingerprint, operation_key, created_at
    FROM intent_capsule_revisions
    WHERE capsule_id = ${id} AND revision = ${revision}
  `;
  return rows[0] ?? null;
}

function ensureOwner(head: HeadRow, ownerKey: string): string {
  const normalized = requiredOwnerKey(ownerKey);
  if (head.owner_digest !== intentCapsuleOwnerDigest(normalized)) fail("FORBIDDEN");
  return normalized;
}

function rowCapsule(
  head: HeadRow,
  revision: RevisionRow,
  ownerKey: string,
  requireCurrent = true,
): IntentCapsule {
  if (revision.capsule_id !== head.id) fail("INVALID_CAPSULE");
  const capsule = restorePayload(revision.payload, ownerKey);
  if (
    revision.fingerprint !== intentCapsuleFingerprint(capsule) &&
    revision.fingerprint !== legacyIntentCapsuleFingerprint(capsule)
  )
    fail("INVALID_CAPSULE");
  if (
    capsule.id !== head.id ||
    (requireCurrent &&
      (capsule.revision !== head.revision ||
        capsule.expiresAt !== dateValue(head.expires_at) ||
        capsule.revokedAt !== dateValue(head.revoked_at)))
  )
    fail("INVALID_CAPSULE");
  return capsule;
}

export async function createPersistedIntentCapsule(input: {
  ownerKey: string;
  ttlMs?: number;
  now?: Date;
}): Promise<IntentCapsule> {
  requireDatabase();
  const ownerKey = requiredOwnerKey(input.ownerKey);
  const capsule = createIntentCapsule({ ownerKey, ttlMs: input.ttlMs, now: input.now });
  await ensureIntentCapsuleStoreSchema();
  const payload = intentCapsuleStoragePayload(capsule);
  const s = sql();
  await s.begin(async (tx) => {
    const digest = intentCapsuleOwnerDigest(ownerKey);
    await lockConsent(tx, digest);
    await requireActiveConsent(tx, digest, input.now ?? new Date());
    await tx`
      INSERT INTO intent_capsule_heads
        (id, owner_digest, revision, created_at, expires_at, revoked_at)
      VALUES
        (${capsule.id}, ${intentCapsuleOwnerDigest(ownerKey)}, ${capsule.revision},
         ${capsule.createdAt}, ${capsule.expiresAt}, ${capsule.revokedAt})
    `;
    await tx`
      INSERT INTO intent_capsule_revisions
        (capsule_id, revision, payload, fingerprint, operation_key, actor_kind, created_at)
      VALUES
        (${capsule.id}, ${capsule.revision}, ${sql().json(payload as never)}::jsonb,
         ${intentCapsuleFingerprint(capsule)}, ${`create:${capsule.id}`}, 'system', ${capsule.createdAt})
    `;
  });
  return capsule;
}

export async function readPersistedIntentCapsule(
  id: string,
  actor: IntentCapsuleReadActor,
): Promise<IntentCapsule | null> {
  requireDatabase();
  const normalizedId = capsuleId(id);
  await ensureIntentCapsuleStoreSchema();
  const s = sql();
  const head = await readHead(s, normalizedId);
  if (!head) return null;
  const ownerKey =
    actor.kind === "owner" ? ensureOwner(head, actor.ownerKey) : managerOwnerKey(head.owner_digest);
  await requireActiveConsent(s, head.owner_digest, new Date());
  const revision = await readRevision(s, normalizedId, head.revision);
  if (!revision) fail("INVALID_CAPSULE");
  return rowCapsule(head, revision, ownerKey);
}

/** Return the owner's newest active capsule for bot and concierge surfaces. */
export async function readLatestPersistedIntentCapsule(
  ownerKey: string,
): Promise<IntentCapsule | null> {
  requireDatabase();
  const normalizedOwner = requiredOwnerKey(ownerKey);
  await ensureIntentCapsuleStoreSchema();
  const s = sql();
  const digest = intentCapsuleOwnerDigest(normalizedOwner);
  await requireActiveConsent(s, digest, new Date());
  const heads = await s<HeadRow[]>`
    SELECT id, owner_digest, revision, created_at, expires_at, revoked_at
    FROM intent_capsule_heads
    WHERE owner_digest = ${digest}
    ORDER BY updated_at DESC
    LIMIT 1
  `;
  const head = heads[0];
  if (!head) return null;
  if (head.revoked_at !== null || new Date(head.expires_at).getTime() <= Date.now()) return null;
  const revision = await readRevision(s, head.id, head.revision);
  if (!revision) fail("INVALID_CAPSULE");
  return rowCapsule(head, revision, normalizedOwner);
}

export async function readPersistedIntentProjection(
  id: string,
  actor: IntentCapsuleReadActor,
  viewer: "owner" | "manager",
  now = new Date(),
): Promise<IntentConstraints | null> {
  if (viewer === "owner" && actor.kind !== "owner") fail("FORBIDDEN");
  if (viewer === "manager" && actor.kind !== "manager") fail("FORBIDDEN");
  const capsule = await readPersistedIntentCapsule(id, actor);
  return capsule ? projectIntentCapsule(capsule, viewer, now) : null;
}

/**
 * Read an already-applied owner mutation before rebuilding the next revision.
 * This is what makes a client retry safe after the first request committed.
 */
export async function readPersistedIntentOperation(
  id: string,
  ownerKey: string,
  operation: string,
): Promise<IntentCapsule | null> {
  requireDatabase();
  const normalizedId = capsuleId(id);
  const normalizedOwner = requiredOwnerKey(ownerKey);
  const normalizedOperation = operationKey(operation);
  await ensureIntentCapsuleStoreSchema();
  const s = sql();
  const head = await readHead(s, normalizedId);
  if (!head) return null;
  ensureOwner(head, normalizedOwner);
  await requireActiveConsent(s, head.owner_digest, new Date());
  const rows = await s<RevisionRow[]>`
    SELECT capsule_id, revision, payload, fingerprint, operation_key, created_at
    FROM intent_capsule_revisions
    WHERE capsule_id = ${normalizedId} AND operation_key = ${normalizedOperation}
  `;
  return rows[0] ? rowCapsule(head, rows[0], normalizedOwner, false) : null;
}

export async function appendPersistedIntentCapsuleRevision(input: {
  id: string;
  ownerKey: string;
  expectedRevision: number;
  next: IntentCapsule;
  operationKey: string;
  now?: Date;
}): Promise<PersistedIntentCapsuleResult> {
  requireDatabase();
  const id = capsuleId(input.id);
  const ownerKey = requiredOwnerKey(input.ownerKey);
  const operationKeyValue = operationKey(input.operationKey);
  if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1)
    fail("STALE_REVISION");
  if (
    !validateIntentCapsule(input.next) ||
    input.next.id !== id ||
    input.next.ownerKey !== ownerKey
  )
    fail("INVALID_CAPSULE");
  await ensureIntentCapsuleStoreSchema();
  const s = sql();
  return s.begin(async (tx) => {
    const head = await readHead(tx, id, true);
    if (!head) fail("NOT_FOUND");
    ensureOwner(head, ownerKey);
    await lockConsent(tx, head.owner_digest);
    await requireActiveConsent(tx, head.owner_digest, input.now ?? new Date());
    const replay = await tx<RevisionRow[]>`
      SELECT capsule_id, revision, payload, fingerprint, operation_key, created_at
      FROM intent_capsule_revisions
      WHERE capsule_id = ${id} AND operation_key = ${operationKeyValue}
    `;
    if (replay[0]) {
      const replayed = rowCapsule(head, replay[0], ownerKey);
      if (intentCapsuleFingerprint(replayed) !== intentCapsuleFingerprint(input.next))
        fail("IDEMPOTENCY_CONFLICT");
      return { capsule: replayed, replayed: true };
    }
    if (head.revoked_at !== null) fail("REVOKED");
    if (head.revision !== input.expectedRevision || input.next.revision !== head.revision + 1)
      fail("STALE_REVISION");
    const payload = intentCapsuleStoragePayload(input.next);
    await tx`
      INSERT INTO intent_capsule_revisions
        (capsule_id, revision, payload, fingerprint, operation_key, actor_kind, created_at)
      VALUES
        (${id}, ${input.next.revision}, ${sql().json(payload as never)}::jsonb,
         ${intentCapsuleFingerprint(input.next)}, ${operationKeyValue}, 'owner',
         ${input.now ?? new Date()})
    `;
    await tx`
      UPDATE intent_capsule_heads
      SET revision = ${input.next.revision}, expires_at = ${input.next.expiresAt},
          revoked_at = ${input.next.revokedAt}, updated_at = ${input.now ?? new Date()}
      WHERE id = ${id}
    `;
    return { capsule: input.next, replayed: false };
  });
}

export async function grantIntentCapsuleConsent(input: {
  ownerKey: string;
  now?: Date;
}): Promise<{ expiresAt: string }> {
  requireDatabase();
  const ownerKey = requiredOwnerKey(input.ownerKey);
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) fail("INVALID_OWNER");
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  await ensureIntentCapsuleStoreSchema();
  const s = sql();
  const digest = intentCapsuleOwnerDigest(ownerKey);
  await s.begin(async (tx) => {
    await lockConsent(tx, digest);
    await tx`
      INSERT INTO intent_capsule_consents
        (owner_digest, consent_version, granted_at, expires_at, withdrawn_at)
      VALUES (${digest}, ${INTENT_CAPSULE_STORE_VERSION}, ${now}, ${expiresAt}, NULL)
      ON CONFLICT (owner_digest) DO UPDATE SET
        consent_version = EXCLUDED.consent_version,
        granted_at = EXCLUDED.granted_at,
        expires_at = EXCLUDED.expires_at,
        withdrawn_at = NULL
    `;
    await tx`
      INSERT INTO intent_capsule_consent_events
        (owner_digest, action, consent_version, created_at)
      VALUES (${digest}, 'granted', ${INTENT_CAPSULE_STORE_VERSION}, ${now})
    `;
  });
  return { expiresAt: expiresAt.toISOString() };
}

export async function withdrawIntentCapsuleConsent(input: {
  ownerKey: string;
  now?: Date;
}): Promise<void> {
  requireDatabase();
  const ownerKey = requiredOwnerKey(input.ownerKey);
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) fail("INVALID_OWNER");
  await ensureIntentCapsuleStoreSchema();
  const s = sql();
  const digest = intentCapsuleOwnerDigest(ownerKey);
  await s.begin(async (tx) => {
    await lockConsent(tx, digest);
    await tx`
      UPDATE intent_capsule_consents
      SET expires_at = ${now}, withdrawn_at = ${now}
      WHERE owner_digest = ${digest}
    `;
    await tx`
      INSERT INTO intent_capsule_consent_events
        (owner_digest, action, consent_version, created_at)
      VALUES (${digest}, 'withdrawn', ${INTENT_CAPSULE_STORE_VERSION}, ${now})
    `;
  });
}

export const __intentCapsuleStoreInternals = {
  capsuleId,
  operationKey,
  requiredOwnerKey,
  restorePayload,
  managerOwnerKey,
};
