import { createServerFn } from "@tanstack/react-start";
import {
  getBusyDays,
  getBusyProfilesOn,
  getCalendarCheckedAt,
  getDateDemand,
  setBusyDays,
} from "@/server/calendar";
import { isAdminUser, resolveUser, requirePerm } from "@/server/telegram-auth";
import {
  adminBusyDaysInput,
  adminSetBusyDaysInput,
  busyProfilesOnInput,
  profileBusyDaysInput,
} from "./calendar.schemas";

export {
  adminBusyDaysInput,
  adminSetBusyDaysInput,
  CALENDAR_ADMIN_INIT_DATA_MAX_LENGTH,
} from "./calendar.schemas";

/** Public: busy days of a published profile (no reasons, no guests). */
export const profileBusyDays = createServerFn({ method: "POST" })
  .validator((d: unknown) => profileBusyDaysInput.parse(d))
  .handler(async ({ data }): Promise<string[]> => {
    try {
      const user = resolveUser(data.initData);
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

/** Public: ids of profiles already booked on a day (catalogue date filter). */
export const busyProfilesOn = createServerFn({ method: "POST" })
  .validator((d: unknown) => busyProfilesOnInput.parse(d))
  .handler(async ({ data }): Promise<string[]> => {
    try {
      const user = resolveUser(data.initData);
      return await getBusyProfilesOn(
        data.day,
        user ? { userId: user.id, admin: isAdminUser(user) } : undefined,
      );
    } catch (e) {
      // A failed lookup shows everyone rather than an empty catalogue.
      console.error("[calendar] busy-on-day read failed:", e);
      return [];
    }
  });

export const adminBusyDays = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminBusyDaysInput.parse(d))
  .handler(async ({ data }): Promise<string[]> => {
    requirePerm(data.initData, "profiles");
    return await getBusyDays(data.profileId, false);
  });

export const adminSetBusyDays = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminSetBusyDaysInput.parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "profiles");
    await setBusyDays(data.profileId, data.busy, data.free);
    return { ok: true as const };
  });

/** Owner reports: requests per upcoming date against booked profiles. */
export const adminDateDemand = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminBusyDaysInput.pick({ initData: true }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "stats");
    return await getDateDemand(14);
  });

/** When the profile's calendar was last saved or confirmed by a manager. */
export const adminCalendarCheckedAt = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminBusyDaysInput.parse(d))
  .handler(async ({ data }): Promise<string | null> => {
    requirePerm(data.initData, "profiles");
    return await getCalendarCheckedAt(data.profileId);
  });
