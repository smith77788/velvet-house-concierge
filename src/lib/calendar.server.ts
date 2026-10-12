import { createServerFn } from "@tanstack/react-start";
import { getBusyDays, setBusyDays } from "@/server/calendar";
import { isAdminUser, requireAdmin, verifyInitData } from "@/server/telegram-auth";
import {
  adminBusyDaysInput,
  adminSetBusyDaysInput,
  profileBusyDaysInput,
} from "./calendar.schemas";

export {
  adminBusyDaysInput,
  adminSetBusyDaysInput,
  CALENDAR_ADMIN_INIT_DATA_MAX_LENGTH,
} from "./calendar.schemas";

/** Public: busy days of a published profile (no reasons, no guests). */
export const profileBusyDays = createServerFn({ method: "GET" })
  .validator((d: unknown) => profileBusyDaysInput.parse(d))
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

export const adminBusyDays = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminBusyDaysInput.parse(d))
  .handler(async ({ data }): Promise<string[]> => {
    requireAdmin(data.initData);
    return await getBusyDays(data.profileId, false);
  });

export const adminSetBusyDays = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminSetBusyDaysInput.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await setBusyDays(data.profileId, data.busy, data.free);
    return { ok: true as const };
  });
