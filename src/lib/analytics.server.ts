import { createServerFn } from "@tanstack/react-start";
import { requestClientIp } from "@/server/client-ip";
import { fixedWindowLimiter } from "./rate-limit";
import {
  getAnalytics,
  getPublicResponseTime,
  managerScoreboard,
  type ManagerScore,
  noteAnalyticsEventRejected,
  recordEvent,
  type Analytics,
} from "@/server/analytics";
import { requirePerm } from "@/server/telegram-auth";
import { adminAnalyticsInput, eventInput } from "./analytics.schemas";
import { allowDistributedRateLimit } from "@/server/distributed-rate-limit";

export {
  adminAnalyticsInput,
  ANALYTICS_INIT_DATA_MAX_LENGTH,
  isSafeAnalyticsDimension,
} from "./analytics.schemas";

// ---- public: anonymous product events (see src/server/analytics.ts) ----

export const MAX_TRACKED_EVENT_KEYS = 10_000;
export const allowEvent = fixedWindowLimiter({
  windowMs: 10 * 60 * 1000,
  max: 120,
  maxKeys: MAX_TRACKED_EVENT_KEYS,
});

export const trackEvent = createServerFn({ method: "POST" })
  .validator((d: unknown) => eventInput.parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    // The IP is used only for this in-memory limit and never stored.
    const ip = requestClientIp();
    if (
      !allowEvent(ip) ||
      !(await allowDistributedRateLimit("analytics", ip, {
        windowMs: 10 * 60 * 1000,
        max: 120,
      }))
    ) {
      noteAnalyticsEventRejected();
      return { ok: false };
    }
    try {
      await recordEvent(data);
      return { ok: true };
    } catch (e) {
      console.error("[analytics] recordEvent failed:", e);
      return { ok: false };
    }
  });

// ---- admin: the dashboard ----

export const adminAnalytics = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAnalyticsInput.parse(d))
  .handler(async ({ data }): Promise<Analytics> => {
    requirePerm(data.initData, "stats");
    return getAnalytics(data.days);
  });

/** Per-manager scoreboard for the owner (stats permission). */
export const adminManagerScores = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAnalyticsInput.parse(d))
  .handler(async ({ data }): Promise<ManagerScore[]> => {
    requirePerm(data.initData, "stats");
    return managerScoreboard(data.days);
  });

// ---- public: typical reply time shown next to the request buttons ----

let replyCache: { at: number; minutes: number | null } | null = null;

/** Median manager reply time in minutes, or null when there is too little data. */
export const publicReplyTime = createServerFn({ method: "GET" }).handler(
  async (): Promise<number | null> => {
    if (replyCache && Date.now() - replyCache.at < 10 * 60 * 1000) return replyCache.minutes;
    try {
      const minutes = await getPublicResponseTime();
      replyCache = { at: Date.now(), minutes };
      return minutes;
    } catch (e) {
      console.error("[analytics] reply time failed:", e);
      return null;
    }
  },
);
