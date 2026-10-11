import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  cancelAvailabilityWatch,
  listAvailabilityWatches,
  saveAvailabilityWatch,
} from "@/server/watchlists";
import { dbAvailable } from "@/server/db";
import { verifyInitData } from "@/server/telegram-auth";

const auth = z.object({ initData: z.string().max(8192).default("") });

function userFrom(initData: string) {
  const user = initData ? verifyInitData(initData) : null;
  if (!user) throw new Error("UNAUTHORIZED");
  return user;
}

export const getMyAvailabilityWatches = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    if (!dbAvailable()) return { ok: false as const, watches: [] };
    const user = userFrom(data.initData);
    return { ok: true as const, watches: await listAvailabilityWatches(user.id) };
  });

export const saveMyAvailabilityWatch = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        profileId: z.string().uuid(),
        requestedDay: z.string().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    if (!dbAvailable()) return { ok: false as const, reason: "NO_DB" as const };
    const user = userFrom(data.initData);
    const result = await saveAvailabilityWatch({
      userId: user.id,
      username: user.username,
      firstName: user.first_name,
      profileId: data.profileId,
      requestedDay: data.requestedDay ?? null,
    });
    return { ok: true as const, ...result };
  });

export const cancelMyAvailabilityWatch = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    if (!dbAvailable()) return { ok: false as const };
    const user = userFrom(data.initData);
    return { ok: await cancelAvailabilityWatch(user.id, data.id) };
  });
