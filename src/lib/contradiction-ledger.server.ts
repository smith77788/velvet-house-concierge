import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  buildContradictionLedger,
  createProfileAuditContradictionLedgerStore,
  recordLedgerClaim,
  resolveLedgerContradiction,
  type LedgerClaimKey,
  type LedgerSourceKind,
  type ResolutionStatus,
} from "@/server/contradiction-ledger";
import { requirePerm } from "@/server/telegram-auth";

/**
 * Manager-only transport boundary for the S1 ledger. It intentionally does
 * not depend on Request Room or a UI route, so the owning integration can bind
 * it to the current case projection without widening the write scope of S1.
 */

const initData = z.string().max(16_384);
const caseId = z.string().trim().min(1).max(200);
const idempotencyKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/);
const claimKey = z.enum([
  "availability.window",
  "service.scope",
  "quote.amount",
  "quote.currency",
  "consent.status",
]);
const sourceKind = z.enum(["guest", "profile", "manager", "system"]);
const observedAt = z.string().datetime({ offset: true });

const readInput = z.object({ initData, caseId });
const claimInput = z.object({
  initData,
  caseId,
  key: claimKey,
  value: z.string().trim().min(1).max(240),
  sourceKind,
  sourceRefDigest: z.string().trim().min(1).max(200),
  observedAt,
  idempotencyKey,
});
const resolutionInput = z.object({
  initData,
  caseId,
  contradictionId: z.string().trim().min(1).max(200),
  status: z.enum(["resolved", "dismissed"]),
  selectedClaimId: z.string().trim().min(1).max(200).nullable().optional(),
  reason: z.string().trim().min(3).max(500),
  idempotencyKey,
});

function managerActor(init: string): string {
  return `telegram:${requirePerm(init, "moderation").id}`;
}

export const contradictionLedgerRead = createServerFn({ method: "POST" })
  .validator((value: unknown) => readInput.parse(value))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation");
    const store = createProfileAuditContradictionLedgerStore();
    const current = await store.read(data.caseId);
    return buildContradictionLedger(data.caseId, current.claims, current.resolutions);
  });

export const contradictionLedgerRecordClaim = createServerFn({ method: "POST" })
  .validator((value: unknown) => claimInput.parse(value))
  .handler(async ({ data }) => {
    const actor = managerActor(data.initData);
    return recordLedgerClaim(
      {
        caseId: data.caseId,
        key: data.key as LedgerClaimKey,
        value: data.value,
        sourceKind: data.sourceKind as LedgerSourceKind,
        sourceRefDigest: data.sourceRefDigest,
        observedAt: data.observedAt,
        actor,
        idempotencyKey: data.idempotencyKey,
      },
      createProfileAuditContradictionLedgerStore(),
    );
  });

export const contradictionLedgerResolve = createServerFn({ method: "POST" })
  .validator((value: unknown) => resolutionInput.parse(value))
  .handler(async ({ data }) => {
    const actor = managerActor(data.initData);
    return resolveLedgerContradiction(
      {
        caseId: data.caseId,
        contradictionId: data.contradictionId,
        status: data.status as ResolutionStatus,
        selectedClaimId: data.selectedClaimId ?? null,
        reason: data.reason,
        actor,
        idempotencyKey: data.idempotencyKey,
      },
      createProfileAuditContradictionLedgerStore(),
    );
  });
