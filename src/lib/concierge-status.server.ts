import { createServerFn } from "@tanstack/react-start";
import { conciergeStatus, type ConciergeStatus } from "./concierge-hours";

let cache: { at: number; hours: string; tz: number } | null = null;

/** Open or closed right now, by the owner's working hours (CRM, else the public ones). */
export const fetchConciergeStatus = createServerFn({ method: "GET" }).handler(
  async (): Promise<ConciergeStatus> => {
    if (!cache || Date.now() - cache.at > 60_000) {
      let hours = "";
      let tz = 3;
      try {
        const { dbAvailable, getSettings } = await import("@/server/db");
        if (dbAvailable()) {
          const { crmSettings } = await import("@/server/crm-plus");
          const raw = await getSettings();
          const crm = crmSettings(raw);
          hours = crm.hours || raw.hours || "";
          tz = crm.tzOffset;
        }
      } catch (e) {
        console.error("[concierge-status] settings unavailable:", e);
      }
      cache = { at: Date.now(), hours, tz };
    }
    return conciergeStatus(cache.hours, cache.tz);
  },
);
