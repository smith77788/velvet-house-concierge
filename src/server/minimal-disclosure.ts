import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";
import {
  DISCLOSURE_AUDIENCES,
  DISCLOSURE_CLAIM_CODES,
  DISCLOSURE_PURPOSES,
  type DisclosureAudience,
  type DisclosureClaimCode,
  type DisclosurePurpose,
} from "@/lib/minimal-disclosure.shared";

export {
  DISCLOSURE_AUDIENCES,
  DISCLOSURE_CLAIM_CODES,
  DISCLOSURE_PURPOSES,
} from "@/lib/minimal-disclosure.shared";
export type {
  DisclosureAudience,
  DisclosureClaimCode,
  DisclosurePurpose,
} from "@/lib/minimal-disclosure.shared";

/**
 * S3 Minimal Disclosure Exchange.
 *
 * A trusted operator can issue an opaque, purpose- and audience-bound
 * capability. Authorization returns only a claim code and status. Source
 * documents, raw fields and sensitive evidence never enter this module.
 * This is not proof of age, identity or consent; those remain separate
 * mandatory checks.
 */

export const MINIMAL_DISCLOSURE_CLAIM_EVENT = "minimal_disclosure.claim";
export const MINIMAL_DISCLOSURE_CAPABILITY_EVENT = "minimal_disclosure.capability";
export const MINIMAL_DISCLOSURE_REVOCATION_EVENT = "minimal_disclosure.revocation";
export const MAX_DISCLOSURE_TTL_MS = 30 * 24 * 60 * 60 * 1_000;

export type DisclosureClaim = {
  claimId: string;
  capabilityId: string;
  caseId: string;
  claimCode: DisclosureClaimCode;
  issuerRef: string;
  evidenceDigest: string;
  issuedAt: string;
  expiresAt: string;
  idempotencyKey: string;
};

export type DisclosureCapability = {
  capabilityId: string;
  claimId: string;
  caseId: string;
  claimCode: DisclosureClaimCode;
  audience: DisclosureAudience;
  purpose: DisclosurePurpose;
  issuedAt: string;
  expiresAt: string;
  sourceFields: readonly [];
};

export type DisclosureRevocation = {
  revocationId: string;
  capabilityId: string;
  claimId: string;
  caseId: string;
  actor: string;
  reason: string;
  revokedAt: string;
  idempotencyKey: string;
};

export type DisclosureInspection = {
  claim: DisclosureClaim;
  capability: DisclosureCapability;
  revocation: DisclosureRevocation | null;
};

export type DisclosureAuthorization =
  | {
      ok: true;
      claimCode: DisclosureClaimCode;
      audience: DisclosureAudience;
      purpose: DisclosurePurpose;
      expiresAt: string;
      sourceFields: readonly [];
    }
  | {
      ok: false;
      reason:
        | "NOT_FOUND"
        | "ISSUER_NOT_TRUSTED"
        | "REVOKED"
        | "EXPIRED"
        | "AUDIENCE_MISMATCH"
        | "PURPOSE_MISMATCH";
    };

export class MinimalDisclosureError extends Error {
  constructor(
    public readonly code:
      | "DATABASE_UNAVAILABLE"
      | "CLAIM_CODE_INVALID"
      | "AUDIENCE_INVALID"
      | "PURPOSE_INVALID"
      | "CASE_REQUIRED"
      | "ISSUER_REQUIRED"
      | "EVIDENCE_DIGEST_REQUIRED"
      | "EVIDENCE_DIGEST_INVALID"
      | "ACTOR_REQUIRED"
      | "IDEMPOTENCY_REQUIRED"
      | "REASON_REQUIRED"
      | "ISSUER_NOT_TRUSTED"
      | "EXPIRY_INVALID"
      | "CLAIM_NOT_ELIGIBLE"
      | "DISCLOSURE_IDEMPOTENCY_CONFLICT"
      | "DISCLOSURE_PAYLOAD_INVALID"
      | "DISCLOSURE_READ_FAILED"
      | "DISCLOSURE_WRITE_FAILED",
    options?: { cause?: unknown },
  ) {
    super(code, options);
    this.name = "MinimalDisclosureError";
  }
}

export type DisclosureStore = {
  inspect(capabilityId: string): Promise<DisclosureInspection | null>;
  issue(
    claim: DisclosureClaim,
    capability: DisclosureCapability,
  ): Promise<{ claim: DisclosureClaim; capability: DisclosureCapability; replayed: boolean }>;
  revoke(
    revocation: DisclosureRevocation,
  ): Promise<{ revocation: DisclosureRevocation; replayed: boolean }>;
};

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function required(value: string, code: MinimalDisclosureError["code"], max = 240): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > max) throw new MinimalDisclosureError(code);
  return normalized;
}

function oneOf<T extends string>(
  value: string,
  values: readonly T[],
  code: MinimalDisclosureError["code"],
): T {
  if (!values.includes(value as T)) throw new MinimalDisclosureError(code);
  return value as T;
}

function iso(value: string, code: MinimalDisclosureError["code"]): string {
  const normalized = required(value, code, 80);
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime())) throw new MinimalDisclosureError(code);
  return date.toISOString();
}

function claimId(caseId: string, capabilityId: string): string {
  return `claim:${sha256(`${caseId}|${capabilityId}`)}`;
}

function capabilityId(input: {
  caseId: string;
  claimCode: DisclosureClaimCode;
  audience: DisclosureAudience;
  purpose: DisclosurePurpose;
  idempotencyKey: string;
}): string {
  return `cap:${sha256(Object.values(input).join("|"))}`;
}

function revocationId(capabilityIdValue: string, idempotencyKey: string): string {
  return `revoke:${sha256(`${capabilityIdValue}|${idempotencyKey}`)}`;
}

export function normalizeTrustedIssuers(values: readonly string[]): Set<string> {
  return new Set(values.map((value) => value.trim()).filter(Boolean));
}

function ensureTrusted(issuerRef: string, trustedIssuers: ReadonlySet<string>): string {
  const normalized = required(issuerRef, "ISSUER_REQUIRED");
  if (!trustedIssuers.has(normalized)) throw new MinimalDisclosureError("ISSUER_NOT_TRUSTED");
  return normalized;
}

function normalizeEvidenceDigest(value: string): string {
  const normalized = required(value, "EVIDENCE_DIGEST_REQUIRED", 200);
  if (
    !/^sha256:[A-Za-z0-9][A-Za-z0-9._:-]{7,191}$/u.test(normalized) ||
    /[\r\n\s]/u.test(normalized)
  ) {
    throw new MinimalDisclosureError("EVIDENCE_DIGEST_INVALID");
  }
  return normalized;
}

function validateExpiry(issuedAt: string, expiresAt: string): string {
  const issued = Date.parse(issuedAt);
  const expiry = Date.parse(expiresAt);
  if (
    !Number.isFinite(issued) ||
    !Number.isFinite(expiry) ||
    expiry <= issued ||
    expiry - issued > MAX_DISCLOSURE_TTL_MS
  )
    throw new MinimalDisclosureError("EXPIRY_INVALID");
  return new Date(expiry).toISOString();
}

export type IssueDisclosureInput = {
  caseId: string;
  claimCode: DisclosureClaimCode;
  audience: DisclosureAudience;
  purpose: DisclosurePurpose;
  issuerRef: string;
  evidenceDigest: string;
  expiresAt: string;
  idempotencyKey: string;
};

export async function issueDisclosureCapability(
  input: IssueDisclosureInput,
  store: DisclosureStore,
  trustedIssuers: ReadonlySet<string>,
  now = new Date(),
): Promise<{ claim: DisclosureClaim; capability: DisclosureCapability; replayed: boolean }> {
  const caseId = required(input.caseId, "CASE_REQUIRED");
  const claimCode = oneOf(input.claimCode, DISCLOSURE_CLAIM_CODES, "CLAIM_CODE_INVALID");
  const audience = oneOf(input.audience, DISCLOSURE_AUDIENCES, "AUDIENCE_INVALID");
  const purpose = oneOf(input.purpose, DISCLOSURE_PURPOSES, "PURPOSE_INVALID");
  const issuerRef = ensureTrusted(input.issuerRef, trustedIssuers);
  const evidenceDigest = normalizeEvidenceDigest(input.evidenceDigest);
  const idempotencyKey = required(input.idempotencyKey, "IDEMPOTENCY_REQUIRED");
  const issuedAt = now.toISOString();
  const expiresAt = validateExpiry(issuedAt, iso(input.expiresAt, "EXPIRY_INVALID"));
  const id = capabilityId({ caseId, claimCode, audience, purpose, idempotencyKey });
  const claim: DisclosureClaim = {
    claimId: claimId(caseId, id),
    capabilityId: id,
    caseId,
    claimCode,
    issuerRef,
    evidenceDigest,
    issuedAt,
    expiresAt,
    idempotencyKey,
  };
  const capability: DisclosureCapability = {
    capabilityId: id,
    claimId: claim.claimId,
    caseId,
    claimCode,
    audience,
    purpose,
    issuedAt,
    expiresAt,
    sourceFields: [],
  };
  return store.issue(claim, capability);
}

export async function authorizeDisclosure(
  capabilityIdValue: string,
  audience: DisclosureAudience,
  purpose: DisclosurePurpose,
  store: DisclosureStore,
  trustedIssuers: ReadonlySet<string>,
  now = new Date(),
): Promise<DisclosureAuthorization> {
  const inspection = await store.inspect(required(capabilityIdValue, "CASE_REQUIRED"));
  if (!inspection) return { ok: false, reason: "NOT_FOUND" };
  if (!trustedIssuers.has(inspection.claim.issuerRef))
    return { ok: false, reason: "ISSUER_NOT_TRUSTED" };
  if (inspection.revocation) return { ok: false, reason: "REVOKED" };
  if (Date.parse(inspection.capability.expiresAt) <= now.getTime())
    return { ok: false, reason: "EXPIRED" };
  if (inspection.capability.audience !== audience)
    return { ok: false, reason: "AUDIENCE_MISMATCH" };
  if (inspection.capability.purpose !== purpose) return { ok: false, reason: "PURPOSE_MISMATCH" };
  return {
    ok: true,
    claimCode: inspection.capability.claimCode,
    audience: inspection.capability.audience,
    purpose: inspection.capability.purpose,
    expiresAt: inspection.capability.expiresAt,
    sourceFields: [],
  };
}

export async function revokeDisclosure(
  input: {
    capabilityId: string;
    actor: string;
    reason: string;
    idempotencyKey: string;
  },
  store: DisclosureStore,
  now = new Date(),
): Promise<{ revocation: DisclosureRevocation; replayed: boolean }> {
  const capabilityIdValue = required(input.capabilityId, "CASE_REQUIRED");
  const inspection = await store.inspect(capabilityIdValue);
  if (!inspection) throw new MinimalDisclosureError("DISCLOSURE_READ_FAILED");
  const revocation: DisclosureRevocation = {
    revocationId: revocationId(
      capabilityIdValue,
      required(input.idempotencyKey, "IDEMPOTENCY_REQUIRED"),
    ),
    capabilityId: capabilityIdValue,
    claimId: inspection.claim.claimId,
    caseId: inspection.claim.caseId,
    actor: required(input.actor, "ACTOR_REQUIRED", 120),
    reason: required(input.reason, "REASON_REQUIRED", 500),
    revokedAt: now.toISOString(),
    idempotencyKey: input.idempotencyKey.trim(),
  };
  return store.revoke(revocation);
}

export function createInMemoryDisclosureStore(): DisclosureStore {
  const claims = new Map<string, DisclosureClaim>();
  const capabilities = new Map<string, DisclosureCapability>();
  const revocations = new Map<string, DisclosureRevocation>();
  const issueKeys = new Map<string, { claim: DisclosureClaim; capability: DisclosureCapability }>();
  const revokeKeys = new Map<string, DisclosureRevocation>();
  return {
    async inspect(capabilityIdValue) {
      const capability = capabilities.get(capabilityIdValue);
      if (!capability) return null;
      return {
        capability,
        claim: claims.get(capability.claimId)!,
        revocation: revocations.get(capabilityIdValue) ?? null,
      };
    },
    async issue(claim, capability) {
      const key = `${claim.caseId}:${claim.idempotencyKey}`;
      const existing = issueKeys.get(key);
      if (existing) {
        if (existing.capability.capabilityId !== capability.capabilityId)
          throw new MinimalDisclosureError("DISCLOSURE_IDEMPOTENCY_CONFLICT");
        return { ...existing, replayed: true };
      }
      issueKeys.set(key, { claim, capability });
      claims.set(claim.claimId, claim);
      capabilities.set(capability.capabilityId, capability);
      return { claim, capability, replayed: false };
    },
    async revoke(revocation) {
      const existing = revokeKeys.get(`${revocation.capabilityId}:${revocation.idempotencyKey}`);
      if (existing) return { revocation: existing, replayed: true };
      revokeKeys.set(`${revocation.capabilityId}:${revocation.idempotencyKey}`, revocation);
      revocations.set(revocation.capabilityId, revocation);
      return { revocation, replayed: false };
    },
  };
}

type StoredRow = { payload: unknown; actor: string; idempotency_key: string; created_at: string };

function payload(row: StoredRow): Record<string, unknown> {
  const value = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
  if (!value || typeof value !== "object")
    throw new MinimalDisclosureError("DISCLOSURE_PAYLOAD_INVALID");
  return value as Record<string, unknown>;
}

function claimFrom(row: StoredRow): DisclosureClaim {
  const value = payload(row);
  if (
    value.kind !== "claim" ||
    typeof value.claimId !== "string" ||
    typeof value.capabilityId !== "string" ||
    typeof value.caseId !== "string" ||
    typeof value.claimCode !== "string" ||
    typeof value.issuerRef !== "string" ||
    typeof value.evidenceDigest !== "string" ||
    typeof value.issuedAt !== "string" ||
    typeof value.expiresAt !== "string" ||
    typeof value.idempotencyKey !== "string"
  )
    throw new MinimalDisclosureError("DISCLOSURE_PAYLOAD_INVALID");
  if (!/^sha256:[A-Za-z0-9][A-Za-z0-9._:-]{7,191}$/u.test(value.evidenceDigest))
    throw new MinimalDisclosureError("DISCLOSURE_PAYLOAD_INVALID");
  return value as unknown as DisclosureClaim;
}

function capabilityFrom(row: StoredRow): DisclosureCapability {
  const value = payload(row);
  if (
    value.kind !== "capability" ||
    typeof value.capabilityId !== "string" ||
    typeof value.claimId !== "string" ||
    typeof value.caseId !== "string" ||
    typeof value.claimCode !== "string" ||
    typeof value.audience !== "string" ||
    typeof value.purpose !== "string" ||
    typeof value.issuedAt !== "string" ||
    typeof value.expiresAt !== "string" ||
    !Array.isArray(value.sourceFields) ||
    value.sourceFields.length !== 0
  )
    throw new MinimalDisclosureError("DISCLOSURE_PAYLOAD_INVALID");
  return value as unknown as DisclosureCapability;
}

function revocationFrom(row: StoredRow): DisclosureRevocation {
  const value = payload(row);
  if (
    value.kind !== "revocation" ||
    typeof value.revocationId !== "string" ||
    typeof value.capabilityId !== "string" ||
    typeof value.claimId !== "string" ||
    typeof value.caseId !== "string" ||
    typeof value.actor !== "string" ||
    typeof value.reason !== "string" ||
    typeof value.revokedAt !== "string" ||
    typeof value.idempotencyKey !== "string"
  )
    throw new MinimalDisclosureError("DISCLOSURE_PAYLOAD_INVALID");
  return value as unknown as DisclosureRevocation;
}

export function createProfileAuditDisclosureStore(): DisclosureStore {
  async function ready(): Promise<void> {
    if (!dbAvailable()) throw new MinimalDisclosureError("DATABASE_UNAVAILABLE");
    try {
      await ensureSchema();
    } catch (error) {
      throw new MinimalDisclosureError("DATABASE_UNAVAILABLE", { cause: error });
    }
  }

  return {
    async inspect(capabilityIdValue) {
      await ready();
      try {
        const rows = await sql()<StoredRow[]>`
          SELECT payload, actor, idempotency_key, created_at::text AS created_at
          FROM profile_audit_events
          WHERE event IN (${MINIMAL_DISCLOSURE_CLAIM_EVENT}, ${MINIMAL_DISCLOSURE_CAPABILITY_EVENT}, ${MINIMAL_DISCLOSURE_REVOCATION_EVENT})
            AND payload->>'capabilityId' = ${capabilityIdValue}
          ORDER BY id ASC`;
        let claim: DisclosureClaim | null = null;
        let capability: DisclosureCapability | null = null;
        let revocation: DisclosureRevocation | null = null;
        for (const row of rows) {
          const kind = payload(row).kind;
          if (kind === "claim") claim = claimFrom(row);
          else if (kind === "capability") capability = capabilityFrom(row);
          else if (kind === "revocation") revocation = revocationFrom(row);
        }
        return claim && capability ? { claim, capability, revocation } : null;
      } catch (error) {
        if (error instanceof MinimalDisclosureError) throw error;
        throw new MinimalDisclosureError("DISCLOSURE_READ_FAILED", { cause: error });
      }
    },
    async issue(claim, capability) {
      await ready();
      try {
        return await sql().begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`disclosure:${claim.caseId}:${claim.idempotencyKey}`}, 0))`;
          const [existing] = await tx<StoredRow[]>`
            SELECT payload, actor, idempotency_key, created_at::text AS created_at
            FROM profile_audit_events
            WHERE event = ${MINIMAL_DISCLOSURE_CAPABILITY_EVENT}
              AND idempotency_key = ${claim.idempotencyKey}
              AND payload->>'caseId' = ${claim.caseId}
            ORDER BY id DESC LIMIT 1`;
          if (existing) {
            const existingCapability = capabilityFrom(existing);
            const existingClaimRows = await tx<StoredRow[]>`
              SELECT payload, actor, idempotency_key, created_at::text AS created_at
              FROM profile_audit_events
              WHERE event = ${MINIMAL_DISCLOSURE_CLAIM_EVENT}
                AND payload->>'capabilityId' = ${existingCapability.capabilityId}
              ORDER BY id DESC LIMIT 1`;
            if (!existingClaimRows[0])
              throw new MinimalDisclosureError("DISCLOSURE_PAYLOAD_INVALID");
            const existingClaim = claimFrom(existingClaimRows[0]);
            if (existingCapability.capabilityId !== capability.capabilityId)
              throw new MinimalDisclosureError("DISCLOSURE_IDEMPOTENCY_CONFLICT");
            return { claim: existingClaim, capability: existingCapability, replayed: true };
          }
          await tx`INSERT INTO profile_audit_events ${tx({
            profile_id: null,
            event: MINIMAL_DISCLOSURE_CLAIM_EVENT,
            actor: claim.issuerRef.slice(0, 120),
            idempotency_key: claim.idempotencyKey.slice(0, 200),
            payload: sql().json({ kind: "claim", ...claim } as never),
          })}`;
          await tx`INSERT INTO profile_audit_events ${tx({
            profile_id: null,
            event: MINIMAL_DISCLOSURE_CAPABILITY_EVENT,
            actor: claim.issuerRef.slice(0, 120),
            idempotency_key: claim.idempotencyKey.slice(0, 200),
            payload: sql().json({ kind: "capability", ...capability } as never),
          })}`;
          return { claim, capability, replayed: false };
        });
      } catch (error) {
        if (error instanceof MinimalDisclosureError) throw error;
        throw new MinimalDisclosureError("DISCLOSURE_WRITE_FAILED", { cause: error });
      }
    },
    async revoke(revocation) {
      await ready();
      try {
        return await sql().begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`disclosure:${revocation.capabilityId}:${revocation.idempotencyKey}`}, 0))`;
          const [existing] = await tx<StoredRow[]>`
            SELECT payload, actor, idempotency_key, created_at::text AS created_at
            FROM profile_audit_events
            WHERE event = ${MINIMAL_DISCLOSURE_REVOCATION_EVENT}
              AND idempotency_key = ${revocation.idempotencyKey}
              AND payload->>'capabilityId' = ${revocation.capabilityId}
            ORDER BY id DESC LIMIT 1`;
          if (existing) return { revocation: revocationFrom(existing), replayed: true };
          await tx`INSERT INTO profile_audit_events ${tx({
            profile_id: null,
            event: MINIMAL_DISCLOSURE_REVOCATION_EVENT,
            actor: revocation.actor.slice(0, 120),
            idempotency_key: revocation.idempotencyKey.slice(0, 200),
            payload: sql().json({ kind: "revocation", ...revocation } as never),
          })}`;
          return { revocation, replayed: false };
        });
      } catch (error) {
        if (error instanceof MinimalDisclosureError) throw error;
        throw new MinimalDisclosureError("DISCLOSURE_WRITE_FAILED", { cause: error });
      }
    },
  };
}
