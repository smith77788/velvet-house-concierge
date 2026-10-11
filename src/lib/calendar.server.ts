import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getBusyDays, setBusyDays } from "@/server/calendar";
import { isAdminUser, requireAdmin, verifyInitData } from "@/server/telegram-auth";
import { isDayKey } from "./calendar";

export const CALENDAR_ADMIN_INIT_DATA_MAX_LENGTH = 16_384;

const day = z.string().refine(isDayKey, "Неверная дата");

/** Public: busy days of a published profile (no reasons, no guests). */
export const profileBusyDays = createServerFn({ method: "GET" })
  .validator((d: unknown) =>
    z
      .object({ profileId: z.string().trim().max(64), initData: z.string().max(8192).default("") })
      .parse(d),
  )
  .handler(async ({ data }): Promise<string[]> => {
    try {
      const user = data.initData ? verifyInitData(data.initData) : null;
      return await getBusyDays(
        data.profileId,
        true,
        user ? { userId: user.id, admin: isAdminUser(user) } : undefined,
      );
    } catch (e) {
      // The calendar is a hint; a failure must not break the profile page.
      console.error("[calendar] read failed:", e);
      return [];
    }
  });

export const adminBusyDaysInput = z.object({
  initData: z.string().max(CALENDAR_ADMIN_INIT_DATA_MAX_LENGTH),
  profileId: z.string().uuid(),
});

export const adminBusyDays = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminBusyDaysInput.parse(d))
  .handler(async ({ data }): Promise<string[]> => {
    requireAdmin(data.initData);
    return await getBusyDays(data.profileId, false);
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

export const adminSetBusyDays = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminSetBusyDaysInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await setBusyDays(data.profileId, data.busy, data.free);
    return { ok: true as const };
  });
