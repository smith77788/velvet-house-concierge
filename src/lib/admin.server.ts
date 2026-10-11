import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  requireAdmin,
  verifyInitDataDetailed,
  isAdminUser,
  adminIds,
} from "@/server/telegram-auth";
import {
  listProfiles,
  listPhotos,
  listPhotosFor,
  insertProfile,
  updateProfile,
  deleteProfile,
  getPhotoById,
  deletePhoto,
  reorderPhotos,
  appendPhoto,
  getSettings,
  setSetting,
  dbAvailable,
  listLeads,
  deleteLead,
  getStats,
  setProfileTop,
  type DBProfile,
  type DBLead,
  type LeadStatus,
} from "@/server/db";
import { deletePhotoFile, deletePhotoFiles } from "@/server/uploads";
import { changeLeadStatus } from "@/server/inquiry";
import { announceProfile } from "@/server/channel";
import {
  deleteReview,
  listReviews,
  setReviewStatus,
  type DBReview,
} from "@/server/reviews";
import { uploadUrl } from "./catalog.server";
import { BRAND_KEYS, isContentSettingKey } from "./site-content";

export type AdminProfile = DBProfile & { photoCount: number; cover: string | null };
export type { LeadStatus } from "@/server/db";

const authInput = z.object({ initData: z.string() });

export type AdminDenyReason =
  "no_init_data" | "bad_signature" | "expired" | "not_admin" | "no_bot_token";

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
      const own = photos
        .filter((ph) => ph.profile_id === p.id)
        .sort((a, b) => a.sort_order - b.sort_order);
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
    private: z.boolean().optional(),
    status: z.enum(["draft", "published"]).optional(),
  }),
});

export const adminUpdateProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => patchSchema.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await updateProfile(data.id, data.patch);
    if (data.patch.status === "published" || data.patch.private === false)
      void announceProfile(data.id);
    return { ok: true as const };
  });

export const adminDeleteProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: z.string(), id: z.string() }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await deletePhotoFiles(await deleteProfile(data.id));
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
      if ((SETTING_KEYS as readonly string[]).includes(k) || isContentSettingKey(k))
        await setSetting(k, v);
    }
    return { ok: true as const };
  });

// ---------- Top placement and the info channel ----------

export const adminSetTop = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({ initData: z.string(), id: z.string(), days: z.number().int().min(0).max(90) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await setProfileTop(data.id, data.days);
    return { ok: true as const };
  });

export const adminAnnounceProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: z.string(), id: z.string() }).parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    requireAdmin(data.initData);
    return { ok: await announceProfile(data.id) };
  });

// ---------- Guest reviews ----------

export type AdminReview = DBReview;

export const adminListReviews = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<AdminReview[]> => {
    requireAdmin(data.initData);
    if (!dbAvailable()) return [];
    return await listReviews();
  });

export const adminSetReviewStatus = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string(),
        id: z.string().uuid(),
        status: z.enum(["pending", "approved", "rejected"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await setReviewStatus(data.id, data.status);
    return { ok: true as const };
  });

export const adminDeleteReview = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: z.string(), id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await deleteReview(data.id);
    return { ok: true as const };
  });

// ---------- Dashboard ----------

export type AdminStats = {
  profilesTotal: number;
  profilesPublished: number;
  profilesDrafts: number;
  leadsTotal: number;
  leadsNew: number;
};

export const adminStats = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<AdminStats> => {
    requireAdmin(data.initData);
    if (!dbAvailable()) {
      return {
        profilesTotal: 0,
        profilesPublished: 0,
        profilesDrafts: 0,
        leadsTotal: 0,
        leadsNew: 0,
      };
    }
    return await getStats();
  });

// ---------- Create profile (manually, without the bot) ----------

const createSchema = z.object({
  initData: z.string(),
  profile: z.object({
    name: z.string().min(1),
    age: z.number().int().min(18).max(99),
    city_slug: z.string().min(1),
    languages: z.array(z.string()).default([]),
    interests: z.array(z.string()).default([]),
    short_intro: z.string().default(""),
    bio: z.string().default(""),
    height_cm: z.number().int().nullable().default(null),
    availability: z.enum(["available", "limited", "unavailable"]).default("available"),
    travel_available: z.boolean().default(true),
    featured: z.boolean().default(false),
    status: z.enum(["draft", "published"]).default("draft"),
  }),
});

export const adminCreateProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => createSchema.parse(d))
  .handler(async ({ data }): Promise<{ id: string }> => {
    requireAdmin(data.initData);
    const id = await insertProfile(data.profile);
    return { id };
  });

// ---------- Photo management ----------

export type AdminPhoto = { id: string; url: string; sort_order: number };

export const adminListPhotos = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: z.string(), profileId: z.string() }).parse(d))
  .handler(async ({ data }): Promise<AdminPhoto[]> => {
    requireAdmin(data.initData);
    const photos = await listPhotos(data.profileId);
    return photos.map((p) => ({ id: p.id, url: uploadUrl(p.file_name), sort_order: p.sort_order }));
  });

export const adminAddPhotoUrl = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string(),
        profileId: z.string(),
        // Only https images: no javascript:/data: links and no mixed content.
        url: z
          .string()
          .trim()
          .url()
          .regex(/^https:\/\//i),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ id: string }> => {
    requireAdmin(data.initData);
    const id = await appendPhoto(data.profileId, data.url.trim());
    return { id };
  });

export const adminDeletePhoto = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: z.string(), photoId: z.string() }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    const photo = await getPhotoById(data.photoId);
    await deletePhoto(data.photoId);
    // Remove the file from disk only for locally-stored uploads (not URLs).
    if (photo && !/^https?:\/\//i.test(photo.file_name)) await deletePhotoFile(photo.file_name);
    return { ok: true as const };
  });

export const adminReorderPhotos = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({ initData: z.string(), profileId: z.string(), orderedIds: z.array(z.string()) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await reorderPhotos(data.profileId, data.orderedIds);
    return { ok: true as const };
  });

// ---------- Leads (inquiries) ----------

export type AdminLead = DBLead;

export const adminListLeads = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<AdminLead[]> => {
    requireAdmin(data.initData);
    if (!dbAvailable()) return [];
    return await listLeads();
  });

export const adminSetLeadStatus = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string(),
        id: z.string(),
        status: z.enum(["new", "in_progress", "closed"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await changeLeadStatus(data.id, data.status as LeadStatus);
    return { ok: true as const };
  });

export const adminDeleteLead = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: z.string(), id: z.string() }).parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    await deleteLead(data.id);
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
  "info_channel", // public channel where newly published profiles are announced
  ...BRAND_KEYS, // brand name and taglines shown across the site
] as const;
