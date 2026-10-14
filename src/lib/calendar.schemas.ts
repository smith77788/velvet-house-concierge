import { z } from "zod";
import { isDayKey } from "./calendar";

// Input schemas of the calendar server functions. In their own module so the
// client bundle drops them (and zod) along with the stripped validators.

export const CALENDAR_ADMIN_INIT_DATA_MAX_LENGTH = 16_384;

const day = z.string().refine(isDayKey, "Неверная дата");

export const profileBusyDaysInput = z.object({
  profileId: z.string().trim().max(64),
  initData: z.string().max(8192).default(""),
});

export const busyProfilesOnInput = z.object({
  day,
  initData: z.string().max(8192).default(""),
});

export const adminBusyDaysInput = z.object({
  initData: z.string().max(CALENDAR_ADMIN_INIT_DATA_MAX_LENGTH),
  profileId: z.string().uuid(),
});

export const adminSetBusyDaysInput = z
  .object({
    initData: z.string().max(CALENDAR_ADMIN_INIT_DATA_MAX_LENGTH),
    profileId: z.string().uuid(),
    busy: z.array(day).max(400).default([]),
    free: z.array(day).max(400).default([]),
  })
  .superRefine((value, ctx) => {
    const free = new Set(value.free);
    const overlap = value.busy.find((date) => free.has(date));
    if (overlap) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["free"],
        message: `Дата ${overlap} не может быть одновременно занятой и свободной`,
      });
    }
  });
