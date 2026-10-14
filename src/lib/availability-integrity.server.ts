import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  confirmAvailability,
  createAvailabilityHold,
  getAvailabilityReservation,
  getAvailabilitySlot,
  releaseAvailabilityReservation,
} from "@/server/availability-integrity";

const resourceKey = z.string().trim().min(1).max(200);
const instant = z.string().trim().min(1).max(64);
const idempotencyKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/);
const ttl = z
  .number()
  .int()
  .min(1)
  .max(24 * 60 * 60)
  .optional();
const reservationId = z.string().uuid();

const holdInput = z.object({
  resourceKey,
  startAt: instant,
  endAt: instant,
  idempotencyKey,
  holdTtlSeconds: ttl,
});

export const availabilityHold = createServerFn({ method: "POST" })
  .validator((value: unknown) => holdInput.parse(value))
  .handler(({ data }) => createAvailabilityHold(data));

export const availabilityConfirm = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z
      .object({
        reservationId,
        idempotencyKey,
        confirmationTtlSeconds: ttl,
      })
      .parse(value),
  )
  .handler(({ data }) => confirmAvailability(data));

export const availabilityRelease = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ reservationId }).parse(value))
  .handler(({ data }) => releaseAvailabilityReservation(data.reservationId));

export const availabilitySlot = createServerFn({ method: "GET" })
  .validator((value: unknown) =>
    z.object({ resourceKey, startAt: instant, endAt: instant }).parse(value),
  )
  .handler(({ data }) => getAvailabilitySlot(data.resourceKey, data.startAt, data.endAt));

export const availabilityReservation = createServerFn({ method: "GET" })
  .validator((value: unknown) => z.object({ reservationId }).parse(value))
  .handler(({ data }) => getAvailabilityReservation(data.reservationId));
