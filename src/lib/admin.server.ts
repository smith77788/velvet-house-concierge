import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin, verifyInitDataDetailed, isAdminUser, adminIds } from "@/server/telegram-auth";
import {
  listProfiles,
  listPhotosFor,
  updateProfile,
  deleteProfile,
  getSettings,
  setSetting,
  dbAvailable,
  type DBProfile,
} from "@/server/db";
import { uploadUrl } from "./catalog.server";

export type AdminProfile = DBProfile & { photoCount: number; cover: string | null };

const authInput = z.object({ initData: z.string() });

export type AdminDenyReason =
  | "no_init_data"
  | "bad_signature"
  | "expired"
  | "not_admin"
  | "no_bot_token";

export type AdminAccess =
  | { admin: true; dbReady: boolean }
  | {
      admin: false;
      dbReady: boolean;
      reason: AdminDenyReason;
      /** Present only for "not_admin": who is calling, so the owner can fix ADMIN_IDS. */
      user?: { id: number; first_name: string | null; username: string | null };
      /** False when ADMIN_IDS is empty/unparseable on the server. */
      adminsConfigured: boolean;
      /** Age of the signed data in hours (only for "expired"). */
      ageHours?: number;
    };

/**
 * Whether the caller is an admin (used to gate the UI). On denial returns a
 * precise, non-secret reason. Never exposes BOT_TOKEN, hashes or raw initData.
 */
export const checkAdmin = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<AdminAccess> => {
    const dbReady = dbAvailable();
    const adminsConfigured = adminIds().length > 0;
    const r = verifyInitDataDetailed(data.initData);

    if (!r.ok) {
      const ageHours =
        r.reason === "expired" && r.authDate
          ? Math.round((Date.now() / 1000 - r.authDate) / 360) / 10
          : undefined;
      console.warn(
        `[admin] access denied: reason=${r.reason} initDataLen=${data.initData.length}` +
          `${ageHours !== undefined ? ` ageHours=${ageHours}` : ""} adminIds=${adminIds().length}`,
      );
      return { admin: false, dbReady, reason: r.reason, adminsConfigured, ageHours };
    }

    if (!isAdminUser(r.user)) {
      console.warn(
        `[admin] access denied: reason=not_admin userId=${r.user.id} adminIds=${adminIds().length}`,
      );
      return {
        admin: false,
        dbReady,
        reason: "not_admin",
        adminsConfigured,
        user: {
          id: r.user.id,
          first_name: r.user.first_name ?? null,
          username: r.user.username ?? null,
        },
      };
    }

    console.log(`[admin] access granted: userId=${r.user.id}`);
    return { admin: true, dbReady };
  });

export const adminListProfiles = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<AdminProfile[]> => {
    requireAdmin(data.initData);
    const profiles = await listProfiles();
    const photos = await listPhotosFor(profiles.map((p) => p.id));
    return profiles.map((p) => {
      const own = photos.filter((ph) => ph.profile_id === p.id).sort((a, b) => a.sort_order - b.sort_order);
      return { ...p, photoCount: own.length, cover: own[0] ? uploadUrl(own[0].file_name) : null };
    });
  });

const patchSchema = z.object({
  initData: z.string(),
  id: z.string(),
  patch: z.object({
    name: z.string().min(1).optional(),
    age: z.number().int().min(18).max(99).optional(),
    city_slug: z.string().optional(),
    languages: z.array(z.string()).optional(),
    interests: z.array(z.string()).optional(),
    short_intro: z.string().optional(),
    bio: z.string().optional(),
    height_cm: z.number().int().nullable().optional(),
    availability: z.enum(["available", "limited", "unavailable"]).optional(),
    travel_available: z.boolean().optional(),
    featured: z.boolean().optional(),
    status: z.enum(["draft", "published"]).optional(),
  }),
});

export const adminUpdateProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => patchSchema.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await updateProfile(data.id, data.patch);
    return { ok: true as const };
  });

export const adminDeleteProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: z.string(), id: z.string() }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await deleteProfile(data.id);
    return { ok: true as const };
  });

export const adminGetSettings = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<Record<string, string>> => {
    requireAdmin(data.initData);
    return await getSettings();
  });

export const adminSetSettings = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: z.string(), values: z.record(z.string(), z.string()) }).parse(d),
  )
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    for (const [k, v] of Object.entries(data.values)) {
      if ((SETTING_KEYS as readonly string[]).includes(k)) await setSetting(k, v);
    }
    return { ok: true as const };
  });

// All owner-editable settings keys (contacts + moderation/source controls).
export const SETTING_KEYS = [
  "telegram",
  "whatsapp",
  "email",
  "phone",
  "hours",
  "auto_publish", // "1" publish forwarded profiles immediately, "0" save as draft
  "source_channel", // if set, bot accepts profile forwards only from this channel
] as const;
