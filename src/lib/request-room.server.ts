import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isAdminUser, hasPerm, resolveUser } from "@/server/telegram-auth";
import {
  addRequestRoomCommitment,
  confirmRequestRoomAvailabilityHold,
  createRequestRoomAvailabilityHold,
  createRequestRoom,
  getRequestRoom,
  releaseRequestRoomAvailabilityHold,
  requestRoomEnabled,
  RequestRoomError,
  clientRequestRoomView,
  transitionRequestRoom,
  updateRequestRoomItinerary,
  type CommitmentConditions,
  type RequestRoomState,
  type RequestRoomView,
} from "@/server/request-room";
import type { MultiCityPlannerInput } from "@/server/multi-city-planner";
import { isDayKey } from "./calendar";
import { complianceFor } from "@/server/compliance";
import { listPublicTrust } from "@/server/trust";
import { listEffectiveProfileServices } from "@/server/profile-services";
import {
  buildCaseTruthSnapshot,
  toClientCaseTruth,
  type CaseTruthSnapshot,
} from "@/server/case-truth";
import { buildCaseActionPlan, type CaseActionPlan } from "@/server/case-actions";
import {
  buildContradictionLedger,
  createProfileAuditContradictionLedgerStore,
} from "@/server/contradiction-ledger";
import {
  deriveStateWorkKernel,
  projectStateWorkKernel,
  type StateDerivedWorkProjection,
  type WorkActionCode,
  type WorkContradictionState,
} from "@/server/state-derived-work-kernel";

const initData = z.string().max(8192).default("");
const roomId = z.string().uuid();
const idem = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/);

const itinerary = z
  .object({
    legs: z
      .array(
        z.object({
          citySlug: z.string().trim().min(1).max(80),
          startAt: z.string().trim().min(1).max(80),
          endAt: z.string().trim().min(1).max(80),
        }),
      )
      .max(8),
    defaultTransferBufferMinutes: z.number().int().min(0).max(1440).optional(),
  })
  .nullable()
  .default(null);

const snapshot = z.object({
  profileId: z.string().uuid().nullable().default(null),
  profileName: z.string().trim().min(1).max(120),
  city: z.string().trim().min(2).max(120),
  date: z.string().refine(isDayKey, "invalid date").nullable().default(null),
  duration: z.string().trim().max(80).nullable().default(null),
  language: z.string().trim().max(80).nullable().default(null),
  notes: z.string().trim().max(2000).nullable().default(null),
  locale: z.enum(["ru", "en", "ar"]).default("ru"),
  itinerary,
});

const transition = z.object({
  requestId: roomId,
  to: z.enum([
    "received",
    "clarification",
    "matching",
    "availability",
    "quote",
    "payment",
    "confirmed",
    "completed",
    "cancelled",
  ]),
  expectedVersion: z.number().int().positive(),
  idempotencyKey: idem,
});

const commitment = z.object({
  requestId: roomId,
  expectedVersion: z.number().int().positive(),
  idempotencyKey: idem,
  city: z.string().trim().max(120).nullable().default(null),
  date: z.string().refine(isDayKey, "invalid date").nullable().default(null),
  duration: z.string().trim().max(80).nullable().default(null),
  availability: z.enum(["unconfirmed", "confirmed", "unavailable"]).default("unconfirmed"),
  amountMinor: z.number().int().positive().safe().nullable().default(null),
  currency: z.string().trim().max(3).nullable().default(null),
  paymentReference: z.string().trim().max(160).nullable().default(null),
  paymentVerifiedAt: z.string().datetime().nullable().default(null),
  validUntil: z.string().datetime().nullable().default(null),
  notes: z.string().trim().max(1000).nullable().default(null),
  plannerAcknowledged: z.boolean().default(false),
});

const itineraryUpdate = z.object({
  requestId: roomId,
  expectedVersion: z.number().int().positive(),
  idempotencyKey: idem,
  itinerary,
});

const availabilityHold = z.object({
  requestId: roomId,
  expectedVersion: z.number().int().positive(),
  idempotencyKey: idem,
  holdTtlMinutes: z
    .number()
    .int()
    .min(1)
    .max(24 * 60)
    .default(5),
});

const availabilityConfirmation = z.object({
  requestId: roomId,
  expectedVersion: z.number().int().positive(),
  idempotencyKey: idem,
  confirmationTtlMinutes: z
    .number()
    .int()
    .min(1)
    .max(24 * 60)
    .default(15),
});

const availabilityRelease = z.object({
  requestId: roomId,
  expectedVersion: z.number().int().positive(),
  idempotencyKey: idem,
});

export type RequestRoomResult =
  | {
      ok: true;
      room: RequestRoomView;
      truth:
        | (CaseTruthSnapshot & {
            actionPlan: CaseActionPlan;
            workPlan: StateDerivedWorkProjection;
          })
        | (ReturnType<typeof toClientCaseTruth> & { workPlan: StateDerivedWorkProjection })
        | null;
      viewer: "client" | "manager";
      replayed?: boolean;
    }
  | {
      ok: false;
      reason:
        | "unauthorized"
        | "forbidden"
        | "not_found"
        | "disabled"
        | "unavailable"
        | "invalid_transition"
        | "stale_quote"
        | "concurrent_update"
        | "idempotency_conflict"
        | "commitment_required"
        | "payment_confirmation_required"
        | "invalid_commitment"
        | "planner_conflict"
        | "planner_needs_concierge"
        | "planner_commitment_stale"
        | "availability_hold_required"
        | "availability_hold_stale"
        | "availability_hold_in_progress"
        | "availability_hold_not_found";
    };

function viewer(init: string): { id: number; role: "client" | "manager" } | null {
  const user = resolveUser(init);
  if (!user) return null;
  return {
    id: user.id,
    role: isAdminUser(user) && hasPerm(user.id, "leads") ? "manager" : "client",
  };
}

function reason(
  error: unknown,
  role?: "client" | "manager",
): Extract<RequestRoomResult, { ok: false }>["reason"] {
  if (!(error instanceof RequestRoomError)) return "unavailable";
  const map: Record<RequestRoomError["code"], Extract<RequestRoomResult, { ok: false }>["reason"]> =
    {
      DATABASE_UNAVAILABLE: "unavailable",
      NOT_FOUND: "not_found",
      FORBIDDEN: "forbidden",
      IDEMPOTENCY_CONFLICT: "idempotency_conflict",
      CONCURRENT_UPDATE: "concurrent_update",
      INVALID_TRANSITION: "invalid_transition",
      STALE_QUOTE: "stale_quote",
      COMMITMENT_REQUIRED: "commitment_required",
      PAYMENT_CONFIRMATION_REQUIRED: "payment_confirmation_required",
      INVALID_COMMITMENT: "invalid_commitment",
      AVAILABILITY_CONFLICT: "unavailable",
      AVAILABILITY_HOLD_REQUIRED: "availability_hold_required",
      AVAILABILITY_HOLD_STALE: "availability_hold_stale",
      AVAILABILITY_HOLD_CONFLICT: "unavailable",
      AVAILABILITY_HOLD_IN_PROGRESS: "availability_hold_in_progress",
      AVAILABILITY_HOLD_NOT_FOUND: "availability_hold_not_found",
      PLANNER_CONFLICT: "planner_conflict",
      PLANNER_NEEDS_CONCIERGE: "planner_needs_concierge",
      INVALID_ITINERARY: "invalid_commitment",
      PLANNER_COMMITMENT_STALE: "planner_commitment_stale",
    };
  // A client must not be able to distinguish an absent room from another
  // client's room by probing a caller-controlled UUID.
  return role === "client" && map[error.code] === "forbidden" ? "not_found" : map[error.code];
}

async function roomForResponse(
  room: RequestRoomView,
  role: "client" | "manager",
): Promise<{
  room: RequestRoomView;
  truth:
    | (CaseTruthSnapshot & {
        actionPlan: CaseActionPlan;
        workPlan: StateDerivedWorkProjection;
      })
    | (ReturnType<typeof toClientCaseTruth> & { workPlan: StateDerivedWorkProjection })
    | null;
}> {
  const responseRoom = role === "client" ? clientRequestRoomView(room) : room;
  const profileId = room.snapshot.profileId;
  if (!profileId) return { room: responseRoom, truth: null };

  let trust: Awaited<ReturnType<typeof listPublicTrust>>;
  let compliance: Awaited<ReturnType<typeof complianceFor>>;
  let services: Awaited<ReturnType<typeof listEffectiveProfileServices>>;
  let contradictionLedger: Awaited<ReturnType<typeof buildContradictionLedger>> | null;
  try {
    [trust, compliance, services, contradictionLedger] = await Promise.all([
      listPublicTrust([profileId]),
      complianceFor([profileId]),
      listEffectiveProfileServices([profileId]),
      (async () => {
        try {
          const store = createProfileAuditContradictionLedgerStore();
          const current = await store.read(room.id);
          return buildContradictionLedger(room.id, current.claims, current.resolutions);
        } catch {
          return null;
        }
      })(),
    ]);
  } catch {
    return { room: responseRoom, truth: null };
  }
  const now = new Date().toISOString();
  const trustRecord = trust.get(profileId);
  const complianceRecord = compliance.get(profileId);
  const effectiveServices = services.get(profileId) ?? [];
  const consentStatus = complianceRecord?.consentRevokedAt
    ? "rejected"
    : complianceRecord?.consentAt
      ? "verified"
      : "missing";
  const active = room.commitments.find((item) => item.status === "active") ?? null;
  const holdIsActive =
    room.availabilityHold !== null &&
    ["held", "confirming", "confirmed"].includes(room.availabilityHold.state);
  const planner = room.planner
    ? room.planner.status === "ready"
      ? "valid"
      : room.planner.status
    : "not_requested";
  const snapshot = buildCaseTruthSnapshot({
    caseId: room.id,
    version: room.version,
    evaluatedAt: now,
    state: room.state,
    profile: { id: profileId, name: room.snapshot.profileName },
    signals: [
      {
        key: "trust",
        status: trustRecord?.status === "verified" ? "verified" : "missing",
        source: "profile_trust",
        observedAt: trustRecord?.reviewedAt ?? now,
        validUntil: trustRecord?.validUntil ?? null,
      },
      {
        key: "consent",
        status: consentStatus,
        source: "profile_compliance",
        observedAt: complianceRecord?.consentAt ?? now,
        validUntil: complianceRecord?.consentExpiresAt ?? null,
      },
      {
        key: "availability",
        status: holdIsActive ? "verified" : "missing",
        source: "availability_hold",
        observedAt: room.availabilityHold?.updatedAt ?? now,
        validUntil: room.availabilityHold?.expiresAt ?? null,
      },
      {
        key: "services",
        status: effectiveServices.length ? "verified" : "missing",
        source: "profile_service_catalog",
        observedAt: now,
        validUntil: null,
      },
    ],
    planner,
    payment: active?.paymentVerifiedAt
      ? "verified"
      : active?.amountMinor
        ? "pending"
        : "not_required",
    activeHold: holdIsActive,
    commitmentValidUntil: active?.validUntil ?? null,
  });
  const commitmentState = ["quote", "payment", "confirmed"].includes(room.state);
  const quoteState = !commitmentState
    ? ("not_required" as const)
    : !active?.amountMinor
      ? ("missing" as const)
      : active.validUntil && new Date(active.validUntil).getTime() <= Date.parse(now)
        ? ("expired" as const)
        : ("bound" as const);
  const serviceContractState = !commitmentState
    ? ("not_required" as const)
    : active?.serviceContract.length
      ? ("current" as const)
      : ("missing" as const);
  const contradictionState: WorkContradictionState = contradictionLedger
    ? contradictionLedger.blockedActions.length
      ? "open"
      : contradictionLedger.contradictions.length
        ? "resolved"
        : "none"
    : "open";
  const workPlan = deriveStateWorkKernel({
    snapshot,
    disclosure:
      trustRecord?.status === "verified" && consentStatus === "verified" ? "current" : "missing",
    quote: quoteState,
    serviceContract: serviceContractState,
    payment: active?.paymentVerifiedAt
      ? "verified"
      : active?.amountMinor
        ? "pending"
        : "not_required",
    contradiction: contradictionState,
  });
  return {
    room: responseRoom,
    truth:
      role === "client"
        ? {
            ...toClientCaseTruth(snapshot, { id: profileId, name: room.snapshot.profileName }),
            workPlan: projectStateWorkKernel(workPlan, "mini_app"),
          }
        : {
            ...snapshot,
            actionPlan: buildCaseActionPlan(snapshot),
            workPlan: projectStateWorkKernel(workPlan, "manager"),
          },
  };
}

/**
 * Bot-only redacted projection. It deliberately reuses the same Request Room
 * read path as the Mini App, then returns only the action code. The bot cannot
 * execute the action and never receives its token or internal reason codes.
 */
export async function requestRoomBotWorkAction(
  requestId: string,
  actorId: number,
): Promise<WorkActionCode | null> {
  const room = await getRequestRoom(requestId, { id: actorId, role: "client" });
  if (!room) return null;
  const response = await roomForResponse(room, "client");
  if (!response.truth || !("workPlan" in response.truth)) return null;
  return response.truth.workPlan.primary.code;
}

export const requestRoomGet = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData, requestId: roomId }).parse(value))
  .handler(async ({ data }): Promise<RequestRoomResult> => {
    if (!requestRoomEnabled()) return { ok: false, reason: "disabled" };
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    try {
      const room = await getRequestRoom(data.requestId, actor);
      return room
        ? { ok: true, ...(await roomForResponse(room, actor.role)), viewer: actor.role }
        : { ok: false, reason: "not_found" };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });

export const requestRoomCreate = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z.object({ initData, idempotencyKey: idem, snapshot }).parse(value),
  )
  .handler(async ({ data }): Promise<RequestRoomResult> => {
    if (!requestRoomEnabled()) return { ok: false, reason: "disabled" };
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    try {
      const result = await createRequestRoom(actor.id, data.snapshot, data.idempotencyKey);
      const response = await roomForResponse(result.room, actor.role);
      return {
        ok: true,
        ...response,
        viewer: actor.role,
        replayed: result.replayed,
      };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });

export const requestRoomTransition = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData }).merge(transition).parse(value))
  .handler(async ({ data }): Promise<RequestRoomResult> => {
    if (!requestRoomEnabled()) return { ok: false, reason: "disabled" };
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    try {
      const result = await transitionRequestRoom(
        data.requestId,
        actor,
        data.to as RequestRoomState,
        data.expectedVersion,
        data.idempotencyKey,
      );
      const response = await roomForResponse(result.room, actor.role);
      return {
        ok: true,
        ...response,
        viewer: actor.role,
        replayed: result.replayed,
      };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });

export const requestRoomCommitment = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData }).merge(commitment).parse(value))
  .handler(async ({ data }): Promise<RequestRoomResult> => {
    if (!requestRoomEnabled()) return { ok: false, reason: "disabled" };
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "manager") return { ok: false, reason: "forbidden" };
    try {
      const result = await addRequestRoomCommitment(
        data.requestId,
        actor.id,
        data as Partial<CommitmentConditions>,
        data.expectedVersion,
        data.idempotencyKey,
      );
      return {
        ok: true,
        ...(await roomForResponse(result.room, "manager")),
        viewer: "manager",
        replayed: result.replayed,
      };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });

export const requestRoomItinerary = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData }).merge(itineraryUpdate).parse(value))
  .handler(async ({ data }): Promise<RequestRoomResult> => {
    if (!requestRoomEnabled()) return { ok: false, reason: "disabled" };
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    try {
      const result = await updateRequestRoomItinerary(
        data.requestId,
        actor,
        data.itinerary as MultiCityPlannerInput | null,
        data.expectedVersion,
        data.idempotencyKey,
      );
      const response = await roomForResponse(result.room, actor.role);
      return {
        ok: true,
        ...response,
        viewer: actor.role,
        replayed: result.replayed,
      };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });

export const requestRoomAvailabilityHold = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData }).merge(availabilityHold).parse(value))
  .handler(async ({ data }): Promise<RequestRoomResult> => {
    if (!requestRoomEnabled()) return { ok: false, reason: "disabled" };
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "manager") return { ok: false, reason: "forbidden" };
    try {
      const result = await createRequestRoomAvailabilityHold(
        data.requestId,
        actor,
        data.holdTtlMinutes,
        data.expectedVersion,
        data.idempotencyKey,
      );
      return {
        ok: true,
        ...(await roomForResponse(result.room, "manager")),
        viewer: "manager",
        replayed: result.replayed,
      };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });

export const requestRoomAvailabilityConfirm = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z.object({ initData }).merge(availabilityConfirmation).parse(value),
  )
  .handler(async ({ data }): Promise<RequestRoomResult> => {
    if (!requestRoomEnabled()) return { ok: false, reason: "disabled" };
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "manager") return { ok: false, reason: "forbidden" };
    try {
      const result = await confirmRequestRoomAvailabilityHold(
        data.requestId,
        actor,
        data.confirmationTtlMinutes,
        data.expectedVersion,
        data.idempotencyKey,
      );
      return {
        ok: true,
        ...(await roomForResponse(result.room, "manager")),
        viewer: "manager",
        replayed: result.replayed,
      };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });

export const requestRoomAvailabilityRelease = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData }).merge(availabilityRelease).parse(value))
  .handler(async ({ data }): Promise<RequestRoomResult> => {
    if (!requestRoomEnabled()) return { ok: false, reason: "disabled" };
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "manager") return { ok: false, reason: "forbidden" };
    try {
      const result = await releaseRequestRoomAvailabilityHold(
        data.requestId,
        actor,
        data.expectedVersion,
        data.idempotencyKey,
      );
      return {
        ok: true,
        ...(await roomForResponse(result.room, "manager")),
        viewer: "manager",
        replayed: result.replayed,
      };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });
