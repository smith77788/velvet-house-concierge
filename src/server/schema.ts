import { dbAvailable, ensureSchema } from "./db";
import { ensureAnalyticsSchema } from "./analytics";
import { ensureCalendarSchema } from "./calendar";
import { ensureClubSchema } from "./club";
import { ensureCrmSchema } from "./crm";
import { ensureListingSchema } from "./listings";
import { ensureLoyaltySchema } from "./loyalty";
import { ensureReminderSchema } from "./reminders";
import { ensureReviewSchema } from "./reviews";
import { ensureEnhanceSchema } from "./photo-enhance";
import { ensurePhotoHashSchema } from "./photo-hash";
import { ensurePhotoTrustStatusSchema } from "./photo-trust-status";
import { ensureComplianceSchema } from "./compliance";
import { ensureVideoCheckSchema } from "./video-check";
import { ensureModelChatSchema } from "./model-chat";
import { ensureStudioSchema } from "./studio";
import { ensurePrivacySchema } from "./privacy";
import { ensureTrustSchema } from "./trust";
import { ensureProfileServicesSchema } from "./profile-services";
import { repairStringJsonb } from "./jsonb-repair";
import { ensureMarketingSchema } from "./marketing/schema";
import { reportError } from "./alerts";

// Every module creates its own tables lazily, on first use. At boot they are
// all created up front, so that
//  - a migration that fails shows up in the deploy logs right away, not as a
//    broken button hours later;
//  - "start the app once, then run scripts/restore-backup.mjs" really yields
//    every table and column a backup can hold.

const STEPS: [string, () => Promise<void>][] = [
  ["core", ensureSchema],
  ["listings", ensureListingSchema],
  ["crm", ensureCrmSchema],
  ["club", ensureClubSchema],
  ["calendar", ensureCalendarSchema],
  ["analytics", ensureAnalyticsSchema],
  ["reminders", ensureReminderSchema],
  ["reviews", ensureReviewSchema],
  ["loyalty", ensureLoyaltySchema],
  ["photo-enhance", ensureEnhanceSchema],
  ["trust", ensureTrustSchema],
  ["photo-hash", ensurePhotoHashSchema],
  ["photo-trust-status", ensurePhotoTrustStatusSchema],
  ["compliance", ensureComplianceSchema],
  ["video-check", ensureVideoCheckSchema],
  ["model-chat", ensureModelChatSchema],
  ["studio", ensureStudioSchema],
  ["privacy", ensurePrivacySchema],
  ["profile-services", ensureProfileServicesSchema],
  ["jsonb-repair", repairStringJsonb],
  ["marketing", ensureMarketingSchema],
];

/** Create every table and column the app uses. Steps run one at a time. */
export async function ensureAllSchemas(): Promise<void> {
  if (!dbAvailable()) return;
  for (const [, step] of STEPS) await step();
}

/**
 * Run ensureAllSchemas() in the background at boot. A step that fails (e.g.
 * two processes creating the same table at once on a fresh database) is
 * retried once; a second failure is reported to the admins. Never throws.
 */
export function prepareSchemasAtBoot(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  return (async () => {
    for (const [name, step] of STEPS) {
      try {
        await step();
      } catch {
        try {
          await step();
        } catch (e) {
          reportError(`schema:${name}`, e);
        }
      }
    }
  })();
}
