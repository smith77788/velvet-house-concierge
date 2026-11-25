import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { dbAvailable } from "@/server/db";
import { isAdminUser, requirePerm, verifyInitData } from "@/server/telegram-auth";
import { livePresence, recordBeat, type LiveGuest } from "@/server/app-presence";

// Mini App heartbeat (guest side) and the live list (admin side).
// See src/server/app-presence.ts.

export const mePresence = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string().max(8192),
        path: z.string().max(300),
        profileId: z.string().guid().optional(),
        profileName: z.string().trim().max(120).optional(),
        hidden: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = data.initData ? verifyInitData(data.initData) : null;
    // Admins looking at the app are not guests.
    if (!u || isAdminUser(u) || !dbAvailable()) return { ok: false as const };
    try {
      await recordBeat(u.id, data);
    } catch (e) {
      console.warn("[presence] beat failed:", (e as Error).message);
      return { ok: false as const };
    }
    return { ok: true as const };
  });

export const adminLivePresence = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: z.string().max(8192).default("") }).parse(d))
  .handler(async ({ data }): Promise<{ guests: LiveGuest[] }> => {
    requirePerm(data.initData, "leads");
    return { guests: await livePresence() };
  });
