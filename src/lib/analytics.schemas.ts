import { z } from "zod";
import { EVENT_KINDS } from "@/server/analytics";

// Input schemas of the analytics server functions. In their own module so the
// client bundle drops them (and zod) along with the stripped validators.

export const ANALYTICS_INIT_DATA_MAX_LENGTH = 16_384;

// Keep dimensions deliberately narrower than the database column. This is an
// allowlist, not merely a length limit: names, contacts and Telegram IDs must
// never become analytics dimensions by accident.
const SAFE_PROFILE_ID = /^(?:[0-9a-f]{8}-[0-9a-f-]{27,36}|p[0-9a-z_-]{1,31})$/i;
const SAFE_CITY_SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function isSafeAnalyticsDimension(value: string, kind: "profile" | "city"): boolean {
  return kind === "profile" ? SAFE_PROFILE_ID.test(value) : SAFE_CITY_SLUG.test(value);
}

export const eventInput = z.object({
  kind: z.enum(EVENT_KINDS),
  visit: z.string().regex(/^[a-z0-9]{8,32}$/),
  profileId: z
    .string()
    .trim()
    .max(64)
    .refine((value) => isSafeAnalyticsDimension(value, "profile"), "unsafe profile dimension")
    .nullish(),
  citySlug: z
    .string()
    .trim()
    .max(48)
    .refine((value) => isSafeAnalyticsDimension(value, "city"), "unsafe city dimension")
    .nullish(),
  source: z.enum(["web", "tg"]).catch("web"),
});

export const adminAnalyticsInput = z.object({
  initData: z.string().max(ANALYTICS_INIT_DATA_MAX_LENGTH),
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
});
