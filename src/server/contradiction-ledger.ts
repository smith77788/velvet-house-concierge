import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";

/**
 * S1 Contradiction Resolution Ledger.
 *
 * This is a decision-support boundary. It preserves every normalized claim,
 * stores no source text, detects conflicting values deterministically and
 * blocks affected actions until a human records an explicit resolution. It
 * never merges, deletes or overwrites a claim.
 */

export const CONTRADICTION_CLAIM_EVENT = "case_contradiction.claim";
export const CONTRADICTION_RESOLUTION_EVENT = "case_contradiction.resolution";

export type LedgerClaimKey =
  "availability.window" | "service.scope" | "quote.amount" | "quote.currency" | "consent.status";

export type LedgerSourceKind = "guest" | "profile" | "manager" | "system";
export type ContradictionStatus = "open" | "resolved" | "dismissed";
export type ResolutionStatus = Exclude<ContradictionStatus, "open">;

export type LedgerClaimInput = {
  caseId: string;
  key: LedgerClaimKey;
  /** Raw input is used transiently to calculate a fingerprint and is never persisted. */
  value: string;
  sourceKind: LedgerSourceKind;
  sourceRefDigest: string;
  observedAt: string;
  actor: string;
  idempotencyKey: string;
};

export type LedgerClaim = {
  claimId: string;
  caseId: string;
  key: LedgerClaimKey;
  valueFingerprint: string;
  idempotencyKey: string;
  sourceKind: LedgerSourceKind;
  sourceRefDigest: string;
  observedAt: string;
  recordedAt: string;
  actor: string;
};

export type LedgerResolution = {
  resolutionId: string;
  contradictionId: string;
  caseId: string;
  status: ResolutionStatus;
  selectedClaimId: string | null;
  reason: string;
  actor: string;
  idempotencyKey: string;
  createdAt: string;
};

export type LedgerContradiction = {
  contradictionId: string;
  caseId: string;
  key: LedgerClaimKey;
  claimIds: string[];
  affectedActions: string[];
  status: ContradictionStatus;
  resolution: LedgerResolution | null;
};

export type ContradictionLedgerSnapshot = {
  caseId: string;
  claims: LedgerClaim[];
  contradictions: LedgerContradiction[];
  blockedActions: string[];
};

export type PersistedLedgerResult<T> = { value: T; replayed: boolean };

export interface ContradictionLedgerStore {
  read(caseId: string): Promise<{ claims: LedgerClaim[]; resolutions: LedgerResolution[] }>;
  appendClaim(claim: LedgerClaim): Promise<PersistedLedgerResult<LedgerClaim>>;
  appendResolution(resolution: LedgerResolution): Promise<PersistedLedgerResult<LedgerResolution>>;
}

export class ContradictionLedgerError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ContradictionLedgerError";
  }
}

const ACTIONS_BY_KEY: Record<LedgerClaimKey, readonly string[]> = {
  "availability.window": ["availability", "confirm"],
  "service.scope": ["quote", "confirm"],
  "quote.amount": ["quote", "payment"],
  "quote.currency": ["quote", "payment"],
  "consent.status": ["disclosure", "confirm"],
};

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function required(value: string, code: string, max = 200): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > max) throw new ContradictionLedgerError(code);
  return normalized;
}

export function normalizeLedgerValue(value: string): string {
  const normalized = value
    .normalize("NFKC")
    .split("")
    .map((character) => {
      const code = character.charCodeAt(0);
      return code <= 0x1f || code === 0x7f ? " " : character;
    })
    .join("")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("en-US");
  if (!normalized || normalized.length > 240)
    throw new ContradictionLedgerError("LEDGER_VALUE_INVALID");
  return normalized;
}

export function ledgerValueFingerprint(value: string): string {
  return `sha256:${sha256(normalizeLedgerValue(value))}`;
}

function validIso(value: string, code: string): string {
  const normalized = required(value, code, 80);
  if (!Number.isFinite(Date.parse(normalized))) throw new ContradictionLedgerError(code);
  return new Date(normalized).toISOString();
}

function normalizeSourceRefDigest(value: string): string {
  const normalized = required(value, "LEDGER_SOURCE_DIGEST_REQUIRED", 200);
  if (
    !/^sha256:[A-Za-z0-9][A-Za-z0-9._:-]{7,191}$/u.test(normalized) ||
    /[\r\n\s]/u.test(normalized)
  ) {
    throw new ContradictionLedgerError("LEDGER_SOURCE_DIGEST_INVALID");
  }
  return normalized;
}

function normalizeInput(input: LedgerClaimInput): LedgerClaimInput {
  const caseId = required(input.caseId, "LEDGER_CASE_REQUIRED");
  const actor = required(input.actor, "LEDGER_ACTOR_REQUIRED", 120);
  const sourceRefDigest = normalizeSourceRefDigest(input.sourceRefDigest);
  const idempotencyKey = required(input.idempotencyKey, "LEDGER_IDEMPOTENCY_REQUIRED");
  if (!(input.key in ACTIONS_BY_KEY)) throw new ContradictionLedgerError("LEDGER_KEY_INVALID");
  if (!(input.sourceKind in { guest: true, profile: true, manager: true, system: true }))
    throw new ContradictionLedgerError("LEDGER_SOURCE_KIND_INVALID");
  return {
    caseId,
    key: input.key,
    value: normalizeLedgerValue(input.value),
    sourceKind: input.sourceKind,
    sourceRefDigest,
    observedAt: validIso(input.observedAt, "LEDGER_OBSERVED_AT_INVALID"),
    actor,
    idempotencyKey,
  };
}

function claimId(input: LedgerClaimInput): string {
  return `claim:${sha256([input.caseId, input.key, ledgerValueFingerprint(input.value), input.idempotencyKey].join("|"))}`;
}

function contradictionId(caseId: string, key: LedgerClaimKey, claimIds: readonly string[]): string {
  return `contradiction:${sha256([caseId, key, ...claimIds].join("|"))}`;
}

function resolutionId(input: Omit<LedgerResolution, "resolutionId">): string {
  return `resolution:${sha256([input.contradictionId, input.idempotencyKey].join("|"))}`;
}

function sortClaims(claims: readonly LedgerClaim[]): LedgerClaim[] {
  return [...claims].sort((left, right) =>
    `${left.observedAt}|${left.recordedAt}|${left.claimId}`.localeCompare(
      `${right.observedAt}|${right.recordedAt}|${right.claimId}`,
    ),
  );
}

export function buildContradictionLedger(
  caseId: string,
  claims: readonly LedgerClaim[],
  resolutions: readonly LedgerResolution[] = [],
): ContradictionLedgerSnapshot {
  const normalizedCaseId = required(caseId, "LEDGER_CASE_REQUIRED");
  const preservedClaims = sortClaims(claims.filter((claim) => claim.caseId === normalizedCaseId));
  const byKey = new Map<LedgerClaimKey, LedgerClaim[]>();
  for (const claim of preservedClaims) {
    const group = byKey.get(claim.key) ?? [];
    group.push(claim);
    byKey.set(claim.key, group);
  }

  const contradictions: LedgerContradiction[] = [];
  for (const [key, group] of byKey) {
    const distinct = new Set(group.map((claim) => claim.valueFingerprint));
    if (distinct.size < 2) continue;
    const claimIds = group.map((claim) => claim.claimId).sort();
    const id = contradictionId(normalizedCaseId, key, claimIds);
    const resolution =
      [...resolutions]
        .filter((item) => item.contradictionId === id)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0] ?? null;
    contradictions.push({
      contradictionId: id,
      caseId: normalizedCaseId,
      key,
      claimIds,
      affectedActions: [...ACTIONS_BY_KEY[key]],
      status: resolution?.status ?? "open",
      resolution,
    });
  }
  contradictions.sort((left, right) => left.contradictionId.localeCompare(right.contradictionId));
  return {
    caseId: normalizedCaseId,
    claims: preservedClaims,
    contradictions,
    blockedActions: [
      ...new Set(
        contradictions
          .filter((item) => item.status === "open")
          .flatMap((item) => item.affectedActions),
      ),
    ].sort(),
  };
}

export function createInMemoryContradictionLedgerStore(): ContradictionLedgerStore {
  const claims: LedgerClaim[] = [];
  const resolutions: LedgerResolution[] = [];
  const claimByKey = new Map<string, LedgerClaim>();
  const resolutionByKey = new Map<string, LedgerResolution>();
  return {
    async read(caseId) {
      return {
        claims: claims.filter((claim) => claim.caseId === caseId),
        resolutions: resolutions.filter((item) => item.caseId === caseId),
      };
    },
    async appendClaim(claim) {
      const key = `${claim.caseId}:${claim.idempotencyKey}`;
      const existing = claimByKey.get(key);
      if (existing) {
        if (existing.valueFingerprint !== claim.valueFingerprint || existing.key !== claim.key)
          throw new ContradictionLedgerError("LEDGER_IDEMPOTENCY_CONFLICT");
        return { value: existing, replayed: true };
      }
      claimByKey.set(key, claim);
      claims.push(claim);
      return { value: claim, replayed: false };
    },
    async appendResolution(resolution) {
      const key = `${resolution.caseId}:${resolution.idempotencyKey}`;
      const existing = resolutionByKey.get(key);
      if (existing) {
        if (existing.contradictionId !== resolution.contradictionId)
          throw new ContradictionLedgerError("LEDGER_IDEMPOTENCY_CONFLICT");
        return { value: existing, replayed: true };
      }
      resolutionByKey.set(key, resolution);
      resolutions.push(resolution);
      return { value: resolution, replayed: false };
    },
  };
}

export type RecordClaimResult = {
  snapshot: ContradictionLedgerSnapshot;
  claim: LedgerClaim;
  replayed: boolean;
};

export async function recordLedgerClaim(
  input: LedgerClaimInput,
  store: ContradictionLedgerStore,
  now = new Date(),
): Promise<RecordClaimResult> {
  const normalized = normalizeInput(input);
  const claim: LedgerClaim = {
    claimId: claimId(normalized),
    caseId: normalized.caseId,
    key: normalized.key,
    valueFingerprint: ledgerValueFingerprint(normalized.value),
    idempotencyKey: normalized.idempotencyKey,
    sourceKind: normalized.sourceKind,
    sourceRefDigest: normalized.sourceRefDigest,
    observedAt: normalized.observedAt,
    recordedAt: now.toISOString(),
    actor: normalized.actor,
  };
  const persisted = await store.appendClaim(claim);
  const current = await store.read(normalized.caseId);
  return {
    claim: persisted.value,
    replayed: persisted.replayed,
    snapshot: buildContradictionLedger(normalized.caseId, current.claims, current.resolutions),
  };
}

export type ResolveContradictionInput = {
  caseId: string;
  contradictionId: string;
  status: ResolutionStatus;
  selectedClaimId?: string | null;
  reason: string;
  actor: string;
  idempotencyKey: string;
};

export async function resolveLedgerContradiction(
  input: ResolveContradictionInput,
  store: ContradictionLedgerStore,
  now = new Date(),
): Promise<{
  snapshot: ContradictionLedgerSnapshot;
  resolution: LedgerResolution;
  replayed: boolean;
}> {
  const caseId = required(input.caseId, "LEDGER_CASE_REQUIRED");
  const actor = required(input.actor, "LEDGER_ACTOR_REQUIRED", 120);
  const reason = required(input.reason, "LEDGER_RESOLUTION_REASON_REQUIRED", 500);
  const idempotencyKey = required(input.idempotencyKey, "LEDGER_IDEMPOTENCY_REQUIRED");
  const current = await store.read(caseId);
  const before = buildContradictionLedger(caseId, current.claims, current.resolutions);
  const contradiction = before.contradictions.find(
    (item) => item.contradictionId === input.contradictionId,
  );
  if (!contradiction) throw new ContradictionLedgerError("LEDGER_CONTRADICTION_NOT_FOUND");
  const selectedClaimId = input.selectedClaimId ?? null;
  if (input.status === "resolved" && !selectedClaimId)
    throw new ContradictionLedgerError("LEDGER_SELECTED_CLAIM_REQUIRED");
  if (selectedClaimId && !contradiction.claimIds.includes(selectedClaimId))
    throw new ContradictionLedgerError("LEDGER_SELECTED_CLAIM_INVALID");
  const resolutionWithoutId: Omit<LedgerResolution, "resolutionId"> = {
    contradictionId: contradiction.contradictionId,
    caseId,
    status: input.status,
    selectedClaimId,
    reason,
    actor,
    idempotencyKey,
    createdAt: now.toISOString(),
  };
  const resolution: LedgerResolution = {
    ...resolutionWithoutId,
    resolutionId: resolutionId(resolutionWithoutId),
  };
  const persisted = await store.appendResolution(resolution);
  const after = await store.read(caseId);
  return {
    resolution: persisted.value,
    replayed: persisted.replayed,
    snapshot: buildContradictionLedger(caseId, after.claims, after.resolutions),
  };
}

type StoredRow = {
  payload: unknown;
  actor: string;
  idempotency_key: string;
  created_at: string;
};

function storedPayload(row: StoredRow): unknown {
  if (typeof row.payload === "string") {
    try {
      return JSON.parse(row.payload);
    } catch (error) {
      throw new ContradictionLedgerError("LEDGER_PAYLOAD_INVALID", { cause: error });
    }
  }
  return row.payload;
}

function asClaim(row: StoredRow): LedgerClaim {
  const payload = storedPayload(row);
  if (!payload || typeof payload !== "object" || (payload as { kind?: string }).kind !== "claim")
    throw new ContradictionLedgerError("LEDGER_PAYLOAD_INVALID");
  const value = payload as Partial<LedgerClaim>;
  if (
    typeof value.claimId !== "string" ||
    typeof value.caseId !== "string" ||
    typeof value.key !== "string" ||
    typeof value.valueFingerprint !== "string" ||
    typeof value.idempotencyKey !== "string" ||
    typeof value.sourceKind !== "string" ||
    typeof value.sourceRefDigest !== "string" ||
    typeof value.observedAt !== "string" ||
    typeof value.recordedAt !== "string" ||
    typeof value.actor !== "string"
  )
    throw new ContradictionLedgerError("LEDGER_PAYLOAD_INVALID");
  if (
    !(value.key in ACTIONS_BY_KEY) ||
    !(value.sourceKind in { guest: true, profile: true, manager: true, system: true })
  )
    throw new ContradictionLedgerError("LEDGER_PAYLOAD_INVALID");
  return value as LedgerClaim;
}

function asResolution(row: StoredRow): LedgerResolution {
  const payload = storedPayload(row);
  if (
    !payload ||
    typeof payload !== "object" ||
    (payload as { kind?: string }).kind !== "resolution"
  )
    throw new ContradictionLedgerError("LEDGER_PAYLOAD_INVALID");
  const value = payload as Partial<LedgerResolution>;
  if (
    typeof value.resolutionId !== "string" ||
    typeof value.contradictionId !== "string" ||
    typeof value.caseId !== "string" ||
    (value.status !== "resolved" && value.status !== "dismissed") ||
    (value.selectedClaimId !== null && typeof value.selectedClaimId !== "string") ||
    typeof value.reason !== "string" ||
    typeof value.actor !== "string" ||
    typeof value.idempotencyKey !== "string" ||
    typeof value.createdAt !== "string"
  )
    throw new ContradictionLedgerError("LEDGER_PAYLOAD_INVALID");
  return value as LedgerResolution;
}

/** Durable adapter using the existing append-only profile audit table. */
export function createProfileAuditContradictionLedgerStore(): ContradictionLedgerStore {
  async function ready(): Promise<void> {
    if (!dbAvailable()) throw new ContradictionLedgerError("DATABASE_UNAVAILABLE");
    try {
      await ensureSchema();
    } catch (error) {
      throw new ContradictionLedgerError("DATABASE_UNAVAILABLE", { cause: error });
    }
  }

  return {
    async read(caseId) {
      await ready();
      try {
        const rows = await sql()<StoredRow[]>`
          SELECT payload, actor, idempotency_key, created_at::text AS created_at
          FROM profile_audit_events
          WHERE event IN (${CONTRADICTION_CLAIM_EVENT}, ${CONTRADICTION_RESOLUTION_EVENT})
            AND payload->>'caseId' = ${caseId}
          ORDER BY id ASC`;
        const claims: LedgerClaim[] = [];
        const resolutions: LedgerResolution[] = [];
        for (const row of rows) {
          const kind = (storedPayload(row) as { kind?: string } | null)?.kind;
          if (kind === "claim") claims.push(asClaim(row));
          else if (kind === "resolution") resolutions.push(asResolution(row));
          else throw new ContradictionLedgerError("LEDGER_PAYLOAD_INVALID");
        }
        return { claims, resolutions };
      } catch (error) {
        if (error instanceof ContradictionLedgerError) throw error;
        throw new ContradictionLedgerError("LEDGER_READ_FAILED", { cause: error });
      }
    },
    async appendClaim(claim) {
      await ready();
      try {
        return await sql().begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`ledger:${claim.caseId}:${claim.idempotencyKey}`}, 0))`;
          const [existing] = await tx<StoredRow[]>`
            SELECT payload, actor, idempotency_key, created_at::text AS created_at
            FROM profile_audit_events
            WHERE event = ${CONTRADICTION_CLAIM_EVENT}
              AND idempotency_key = ${claim.idempotencyKey}
              AND payload->>'caseId' = ${claim.caseId}
            ORDER BY id DESC LIMIT 1`;
          if (existing) {
            const value = asClaim(existing);
            if (value.key !== claim.key || value.valueFingerprint !== claim.valueFingerprint)
              throw new ContradictionLedgerError("LEDGER_IDEMPOTENCY_CONFLICT");
            return { value, replayed: true };
          }
          const [inserted] = await tx<StoredRow[]>`
            INSERT INTO profile_audit_events ${tx({
              profile_id: null,
              event: CONTRADICTION_CLAIM_EVENT,
              actor: claim.actor.slice(0, 120),
              idempotency_key: claim.idempotencyKey.slice(0, 200),
              payload: sql().json({ kind: "claim", ...claim } as never),
            })}
            RETURNING payload, actor, idempotency_key, created_at::text AS created_at`;
          if (!inserted) throw new ContradictionLedgerError("LEDGER_NOT_PERSISTED");
          return { value: asClaim(inserted), replayed: false };
        });
      } catch (error) {
        if (error instanceof ContradictionLedgerError) throw error;
        throw new ContradictionLedgerError("LEDGER_WRITE_FAILED", { cause: error });
      }
    },
    async appendResolution(resolution) {
      await ready();
      try {
        return await sql().begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`ledger:${resolution.caseId}:${resolution.idempotencyKey}`}, 0))`;
          const [existing] = await tx<StoredRow[]>`
            SELECT payload, actor, idempotency_key, created_at::text AS created_at
            FROM profile_audit_events
            WHERE event = ${CONTRADICTION_RESOLUTION_EVENT}
              AND idempotency_key = ${resolution.idempotencyKey}
              AND payload->>'caseId' = ${resolution.caseId}
            ORDER BY id DESC LIMIT 1`;
          if (existing) {
            const value = asResolution(existing);
            if (value.contradictionId !== resolution.contradictionId)
              throw new ContradictionLedgerError("LEDGER_IDEMPOTENCY_CONFLICT");
            return { value, replayed: true };
          }
          const [inserted] = await tx<StoredRow[]>`
            INSERT INTO profile_audit_events ${tx({
              profile_id: null,
              event: CONTRADICTION_RESOLUTION_EVENT,
              actor: resolution.actor.slice(0, 120),
              idempotency_key: resolution.idempotencyKey.slice(0, 200),
              payload: sql().json({ kind: "resolution", ...resolution } as never),
            })}
            RETURNING payload, actor, idempotency_key, created_at::text AS created_at`;
          if (!inserted) throw new ContradictionLedgerError("LEDGER_NOT_PERSISTED");
          return { value: asResolution(inserted), replayed: false };
        });
      } catch (error) {
        if (error instanceof ContradictionLedgerError) throw error;
        throw new ContradictionLedgerError("LEDGER_WRITE_FAILED", { cause: error });
      }
    },
  };
}
