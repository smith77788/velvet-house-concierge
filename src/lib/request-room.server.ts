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
  | { ok: true; room: RequestRoomView; viewer: "client" | "manager"; replayed?: boolean }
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

function roomForResponse(room: RequestRoomView, role: "client" | "manager"): RequestRoomView {
  return role === "client" ? clientRequestRoomView(room) : room;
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
        ? { ok: true, room: roomForResponse(room, actor.role), viewer: actor.role }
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
      return {
        ok: true,
        room: roomForResponse(result.room, actor.role),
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
      return {
        ok: true,
        room: roomForResponse(result.room, actor.role),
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
      return { ok: true, room: result.room, viewer: "manager", replayed: result.replayed };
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
      return {
        ok: true,
        room: roomForResponse(result.room, actor.role),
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
      return { ok: true, room: result.room, viewer: "manager", replayed: result.replayed };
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
      return { ok: true, room: result.room, viewer: "manager", replayed: result.replayed };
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
      return { ok: true, room: result.room, viewer: "manager", replayed: result.replayed };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });
