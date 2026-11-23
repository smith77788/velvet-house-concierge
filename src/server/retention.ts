import { dbAvailable, purgeClosedLeads } from "./db";
import { purgeOldEvents } from "./analytics";
import { purgePastBusyDays } from "./calendar";
import { purgeExpiredTrustReports } from "./trust";
import { localizeClosedProfileLinkPhotos } from "./photo-url-migration";
import { withDistributedJobLock } from "./distributed-job-lock";
import { noteJob } from "./job-health";
import { purgeOldPostReach } from "./post-reach";
import { purgeOldScheduledPosts } from "./scheduled-posts";

// Guests' contact details should not be kept longer than needed (152-FZ,
// GDPR). Closed requests are deleted after LEAD_RETENTION_DAYS (default 180);
// open ones are never touched. Set LEAD_RETENTION_DAYS=0 to keep everything.

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_RETENTION_DAYS = 180;

export function retentionDays(raw = process.env.LEAD_RETENTION_DAYS): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_RETENTION_DAYS;
  const n = Number(raw);
  // Only an explicit zero disables cleanup. Invalid or fractional values must
  // not silently turn a privacy safeguard off.
  if (n === 0) return 0;
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_RETENTION_DAYS;
}

let timer: ReturnType<typeof setInterval> | undefined;

async function sweep(days: number): Promise<void> {
  await withDistributedJobLock("job:lead-retention", async () => {
    let failure: unknown;
    // days = 0 keeps requests forever; the other housekeeping still runs.
    if (days > 0) {
      try {
        const removed = await purgeClosedLeads(days);
        if (removed)
          console.log(`[retention] deleted ${removed} closed lead(s) older than ${days} days`);
      } catch (e) {
        failure ??= e;
        console.error("[retention] cleanup failed:", e);
      }
    }
    try {
      await purgeOldEvents(); // anonymous analytics events older than ~13 months
    } catch (e) {
      failure ??= e;
      console.error("[retention] event cleanup failed:", e);
    }
    try {
      await purgePastBusyDays(); // past days of the availability calendar
    } catch (e) {
      failure ??= e;
      console.error("[retention] calendar cleanup failed:", e);
    }
    try {
      const removed = await purgeExpiredTrustReports();
      if (removed) console.log(`[retention] deleted ${removed} expired trust report(s)`);
    } catch (e) {
      failure ??= e;
      console.error("[retention] trust report cleanup failed:", e);
    }
    try {
      await purgeOldPostReach(); // per-post shares/opens beyond the reporting window
      await purgeOldScheduledPosts(); // published/canceled scheduled posts
    } catch (e) {
      failure ??= e;
      console.error("[retention] post history cleanup failed:", e);
    }
    try {
      await localizeClosedProfileLinkPhotos();
    } catch (e) {
      failure ??= e;
      console.error("[retention] linked photo copy failed:", e);
    }
    noteJob("lead-retention", failure);
  });
}

/** Run the cleanup now and then once a day. Idempotent; no-op without a DB. */
export function startLeadRetention(): void {
  const days = retentionDays();
  if (timer || !dbAvailable()) return;
  const run = () =>
    void sweep(days).catch((e) => {
      noteJob("lead-retention", e);
      console.error("[retention] pass failed:", e);
    });
  run();
  timer = setInterval(run, DAY_MS);
  timer.unref?.();
}
