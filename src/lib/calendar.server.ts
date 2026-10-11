import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getBusyDays, setBusyDays } from "@/server/calendar";
import { requireAdmin } from "@/server/telegram-auth";
import { isDayKey } from "./calendar";

const day = z.string().refine(isDayKey, "Неверная дата");

/** Public: busy days of a published profile (no reasons, no guests). */
export const profileBusyDays = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ profileId: z.string().trim().max(64) }).parse(d))
  .handler(async ({ data }): Promise<string[]> => {
    try {
      return await getBusyDays(data.profileId);
    } catch (e) {
      // The calendar is a hint; a failure must not break the profile page.
      console.error("[calendar] read failed:", e);
      return [];
    }
  });

export const adminBusyDays = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: z.string(), profileId: z.string().trim().max(64) }).parse(d),
  )
  .handler(async ({ data }): Promise<string[]> => {
    requireAdmin(data.initData);
    return await getBusyDays(data.profileId, false);
  });

export const adminSetBusyDays = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string(),
        profileId: z.string().trim().max(64),
        busy: z.array(day).max(400).default([]),
        free: z.array(day).max(400).default([]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await setBusyDays(data.profileId, data.busy, data.free);
    return { ok: true as const };
  });
