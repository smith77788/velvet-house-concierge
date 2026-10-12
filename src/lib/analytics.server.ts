import { createServerFn } from "@tanstack/react-start";
import { requestClientIp } from "@/server/client-ip";
import {
  getAnalytics,
  getPublicResponseTime,
  noteAnalyticsEventRejected,
  recordEvent,
  type Analytics,
} from "@/server/analytics";
import { requireAdmin } from "@/server/telegram-auth";
import { adminAnalyticsInput, eventInput } from "./analytics.schemas";

export {
  adminAnalyticsInput,
  ANALYTICS_INIT_DATA_MAX_LENGTH,
  isSafeAnalyticsDimension,
} from "./analytics.schemas";

// ---- public: anonymous product events (see src/server/analytics.ts) ----

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 120;
export const MAX_TRACKED_EVENT_KEYS = 10_000;
const hits = new Map<string, { count: number; resetAt: number }>();

export function allowEvent(key: string, now = Date.now()): boolean {
  if (!hits.has(key) && hits.size >= MAX_TRACKED_EVENT_KEYS) {
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    // Rotating spoofed addresses can keep every entry active. Evict the
    // oldest key so anonymous event tracking cannot grow the process forever.
    if (hits.size >= MAX_TRACKED_EVENT_KEYS) {
      const oldest = hits.keys().next().value;
      if (oldest !== undefined) hits.delete(oldest);
    }
  }
  const h = hits.get(key);
  if (!h || h.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  return ++h.count <= MAX_PER_WINDOW;
}

export const trackEvent = createServerFn({ method: "POST" })
  .validator((d: unknown) => eventInput.parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    // The IP is used only for this in-memory limit and never stored.
    const ip = requestClientIp();
    if (!allowEvent(ip)) {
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
    requireAdmin(data.initData);
    return getAnalytics(data.days);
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
