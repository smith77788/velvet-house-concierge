import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  createPersistedIntentCapsule,
  grantIntentCapsuleConsent,
  IntentCapsuleStoreError,
  appendPersistedIntentCapsuleRevision,
  readPersistedIntentCapsule,
  readPersistedIntentOperation,
  readPersistedIntentProjection,
  withdrawIntentCapsuleConsent,
} from "@/server/intent-capsule-store";
import {
  revokeIntentCapsule,
  revokeIntentField,
  projectIntentCapsule,
  upsertIntentField,
} from "@/server/intent-capsule";
import { requirePerm, verifyInitData } from "@/server/telegram-auth";

const initData = z.string().max(16_384);
const capsuleId = z.string().regex(/^intent-[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/);
const operationKey = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/);
const authInput = z.object({ initData });
const createInput = authInput.extend({
  ttlMs: z.number().int().positive().max(86_400_000).optional(),
});
const readInput = authInput.extend({ capsuleId });
const managerReadInput = readInput;
const fieldInput = authInput.extend({
  capsuleId,
  expectedRevision: z.number().int().positive(),
  value: z.unknown(),
  visibility: z.enum(["private", "shared"]),
  confidence: z.number().min(0).max(1),
  operationKey,
});
const revokeFieldInput = authInput.extend({
  capsuleId,
  expectedRevision: z.number().int().positive(),
  fieldId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/),
  operationKey,
});

type CapsuleFailure =
  | "AUTH_REQUIRED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "CONSENT_REQUIRED"
  | "UNAVAILABLE"
  | "STALE_REVISION"
  | "REVOKED"
  | "INVALID_INPUT"
  | "IDEMPOTENCY_CONFLICT";

function failure(error: unknown): CapsuleFailure {
  if (error instanceof IntentCapsuleStoreError) {
    if (error.code === "NOT_FOUND") return "NOT_FOUND";
    if (error.code === "FORBIDDEN") return "FORBIDDEN";
    if (error.code === "CONSENT_REQUIRED") return "CONSENT_REQUIRED";
    if (error.code === "DATABASE_UNAVAILABLE") return "UNAVAILABLE";
    if (error.code === "STALE_REVISION") return "STALE_REVISION";
    if (error.code === "REVOKED") return "REVOKED";
    if (error.code === "IDEMPOTENCY_CONFLICT") return "IDEMPOTENCY_CONFLICT";
  }
  return "INVALID_INPUT";
}

function ownerKey(init: string): string | null {
  const user = verifyInitData(init);
  return user ? `telegram:${user.id}` : null;
}

export const intentCapsuleCreate = createServerFn({ method: "POST" })
  .validator((value: unknown) => createInput.parse(value))
  .handler(async ({ data }) => {
    const key = ownerKey(data.initData);
    if (!key) return { ok: false as const, reason: "AUTH_REQUIRED" as const };
    try {
      const capsule = await createPersistedIntentCapsule({ ownerKey: key, ttlMs: data.ttlMs });
      return {
        ok: true as const,
        capsuleId: capsule.id,
        revision: capsule.revision,
        expiresAt: capsule.expiresAt,
      };
    } catch (error) {
      return { ok: false as const, reason: failure(error) };
    }
  });

export const intentCapsuleGrantConsent = createServerFn({ method: "POST" })
  .validator((value: unknown) => authInput.parse(value))
  .handler(async ({ data }) => {
    const key = ownerKey(data.initData);
    if (!key) return { ok: false as const, reason: "AUTH_REQUIRED" as const };
    try {
      return { ok: true as const, ...(await grantIntentCapsuleConsent({ ownerKey: key })) };
    } catch (error) {
      return { ok: false as const, reason: failure(error) };
    }
  });

export const intentCapsuleWithdrawConsent = createServerFn({ method: "POST" })
  .validator((value: unknown) => authInput.parse(value))
  .handler(async ({ data }) => {
    const key = ownerKey(data.initData);
    if (!key) return { ok: false as const, reason: "AUTH_REQUIRED" as const };
    try {
      await withdrawIntentCapsuleConsent({ ownerKey: key });
      return { ok: true as const };
    } catch (error) {
      return { ok: false as const, reason: failure(error) };
    }
  });

export const intentCapsuleGet = createServerFn({ method: "POST" })
  .validator((value: unknown) => readInput.parse(value))
  .handler(async ({ data }) => {
    const key = ownerKey(data.initData);
    if (!key) return { ok: false as const, reason: "AUTH_REQUIRED" as const };
    try {
      const projection = await readPersistedIntentProjection(
        data.capsuleId,
        { kind: "owner", ownerKey: key },
        "owner",
      );
      return projection
        ? { ok: true as const, projection }
        : { ok: false as const, reason: "NOT_FOUND" as const };
    } catch (error) {
      return { ok: false as const, reason: failure(error) };
    }
  });

export const intentCapsuleManagerGet = createServerFn({ method: "POST" })
  .validator((value: unknown) => managerReadInput.parse(value))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "leads");
    try {
      const projection = await readPersistedIntentProjection(
        data.capsuleId,
        { kind: "manager" },
        "manager",
      );
      return projection
        ? { ok: true as const, projection }
        : { ok: false as const, reason: "NOT_FOUND" as const };
    } catch (error) {
      return { ok: false as const, reason: failure(error) };
    }
  });

export const intentCapsuleAddField = createServerFn({ method: "POST" })
  .validator((value: unknown) => fieldInput.parse(value))
  .handler(async ({ data }) => {
    const key = ownerKey(data.initData);
    if (!key) return { ok: false as const, reason: "AUTH_REQUIRED" as const };
    try {
      const replay = await readPersistedIntentOperation(data.capsuleId, key, data.operationKey);
      if (replay)
        return {
          ok: true as const,
          replayed: true as const,
          projection: projectIntentCapsule(replay, "owner"),
        };
      const current = await readPersistedIntentCapsule(data.capsuleId, {
        kind: "owner",
        ownerKey: key,
      });
      if (!current) return { ok: false as const, reason: "NOT_FOUND" as const };
      const next = upsertIntentField(current, {
        expectedRevision: data.expectedRevision,
        value: data.value,
        source: "user",
        visibility: data.visibility,
        confidence: data.confidence,
      });
      const result = await appendPersistedIntentCapsuleRevision({
        id: data.capsuleId,
        ownerKey: key,
        expectedRevision: data.expectedRevision,
        next,
        operationKey: data.operationKey,
      });
      return {
        ok: true as const,
        replayed: result.replayed,
        projection: projectIntentCapsule(result.capsule, "owner"),
      };
    } catch (error) {
      return { ok: false as const, reason: failure(error) };
    }
  });

export const intentCapsuleRevokeField = createServerFn({ method: "POST" })
  .validator((value: unknown) => revokeFieldInput.parse(value))
  .handler(async ({ data }) => {
    const key = ownerKey(data.initData);
    if (!key) return { ok: false as const, reason: "AUTH_REQUIRED" as const };
    try {
      const replay = await readPersistedIntentOperation(data.capsuleId, key, data.operationKey);
      if (replay)
        return {
          ok: true as const,
          replayed: true as const,
          projection: projectIntentCapsule(replay, "owner"),
        };
      const current = await readPersistedIntentCapsule(data.capsuleId, {
        kind: "owner",
        ownerKey: key,
      });
      if (!current) return { ok: false as const, reason: "NOT_FOUND" as const };
      const next = revokeIntentField(current, {
        expectedRevision: data.expectedRevision,
        fieldId: data.fieldId,
      });
      const result = await appendPersistedIntentCapsuleRevision({
        id: data.capsuleId,
        ownerKey: key,
        expectedRevision: data.expectedRevision,
        next,
        operationKey: data.operationKey,
      });
      return {
        ok: true as const,
        replayed: result.replayed,
        projection: projectIntentCapsule(result.capsule, "owner"),
      };
    } catch (error) {
      return { ok: false as const, reason: failure(error) };
    }
  });

export const intentCapsuleRevoke = createServerFn({ method: "POST" })
  .validator((value: unknown) => authInput.extend({ capsuleId, operationKey }).parse(value))
  .handler(async ({ data }) => {
    const key = ownerKey(data.initData);
    if (!key) return { ok: false as const, reason: "AUTH_REQUIRED" as const };
    try {
      const replay = await readPersistedIntentOperation(data.capsuleId, key, data.operationKey);
      if (replay) return { ok: true as const, replayed: true as const, revision: replay.revision };
      const current = await readPersistedIntentCapsule(data.capsuleId, {
        kind: "owner",
        ownerKey: key,
      });
      if (!current) return { ok: false as const, reason: "NOT_FOUND" as const };
      const next = revokeIntentCapsule(current);
      const result = await appendPersistedIntentCapsuleRevision({
        id: data.capsuleId,
        ownerKey: key,
        expectedRevision: current.revision,
        next,
        operationKey: data.operationKey,
      });
      return { ok: true as const, replayed: result.replayed, revision: result.capsule.revision };
    } catch (error) {
      return { ok: false as const, reason: failure(error) };
    }
  });
