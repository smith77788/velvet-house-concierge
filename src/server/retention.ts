import { dbAvailable, purgeClosedLeads } from "./db";
import { purgeOldEvents } from "./analytics";
import { purgePastBusyDays } from "./calendar";

// Guests' contact details should not be kept longer than needed (152-FZ,
// GDPR). Closed requests are deleted after LEAD_RETENTION_DAYS (default 180);
// open ones are never touched. Set LEAD_RETENTION_DAYS=0 to keep everything.

const DAY_MS = 24 * 60 * 60 * 1000;

export function retentionDays(raw = process.env.LEAD_RETENTION_DAYS): number {
  if (raw === undefined || raw.trim() === "") return 180;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

let timer: ReturnType<typeof setInterval> | undefined;

async function sweep(days: number): Promise<void> {
  try {
    const removed = await purgeClosedLeads(days);
    if (removed)
      console.log(`[retention] deleted ${removed} closed lead(s) older than ${days} days`);
  } catch (e) {
    console.error("[retention] cleanup failed:", e);
  }
  try {
    await purgeOldEvents(); // anonymous analytics events older than ~13 months
  } catch (e) {
    console.error("[retention] event cleanup failed:", e);
  }
  try {
    await purgePastBusyDays(); // past days of the availability calendar
  } catch (e) {
    console.error("[retention] calendar cleanup failed:", e);
  }
}

/** Run the cleanup now and then once a day. Idempotent; no-op without a DB. */
export function startLeadRetention(): void {
  const days = retentionDays();
  if (timer || !days || !dbAvailable()) return;
  void sweep(days);
  timer = setInterval(() => void sweep(days), DAY_MS);
  timer.unref?.();
}
