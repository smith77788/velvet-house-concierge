import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  confirmAvailability,
  createAvailabilityHold,
  getAvailabilityReservation,
  getAvailabilitySlot,
  releaseAvailabilityReservation,
} from "@/server/availability-integrity";
import { requireAdmin } from "@/server/telegram-auth";

// Request rooms call the availability layer directly; these endpoints are an
// operator tool, so every one of them needs an admin session.
const initData = z.string().max(16_384).default("");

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
  initData,
  resourceKey,
  startAt: instant,
  endAt: instant,
  idempotencyKey,
  holdTtlSeconds: ttl,
});

export const availabilityHold = createServerFn({ method: "POST" })
  .validator((value: unknown) => holdInput.parse(value))
  .handler(({ data: { initData, ...data } }) => {
    requireAdmin(initData);
    return createAvailabilityHold(data);
  });

export const availabilityConfirm = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z
      .object({
        initData,
        reservationId,
        idempotencyKey,
        confirmationTtlSeconds: ttl,
      })
      .parse(value),
  )
  .handler(({ data: { initData, ...data } }) => {
    requireAdmin(initData);
    return confirmAvailability(data);
  });

export const availabilityRelease = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData, reservationId }).parse(value))
  .handler(({ data }) => {
    requireAdmin(data.initData);
    return releaseAvailabilityReservation(data.reservationId);
  });

export const availabilitySlot = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z.object({ initData, resourceKey, startAt: instant, endAt: instant }).parse(value),
  )
  .handler(({ data }) => {
    requireAdmin(data.initData);
    return getAvailabilitySlot(data.resourceKey, data.startAt, data.endAt);
  });

export const availabilityReservation = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData, reservationId }).parse(value))
  .handler(({ data }) => {
    requireAdmin(data.initData);
    return getAvailabilityReservation(data.reservationId);
  });
