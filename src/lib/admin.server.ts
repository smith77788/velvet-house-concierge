import { createServerFn } from "@tanstack/react-start";
import { autopostTimesError } from "./autopost-cadence";
import { normalizeTrustedManagers, TRUSTED_MANAGERS_KEY } from "./trusted-managers";
import { channelChatId } from "@/server/channel";
import {
  dropAutoTexts,
  EDITABLE_TEXT_KEYS,
  textSettingKey,
  TOGGLE_KEYS,
  type EditableTextKey,
  type ToggleKey,
} from "@/server/auto-messages";
import { CLIENT_TEXT } from "@/server/inquiry";
import { EVE_TEXT_RU, REBOOK_TEXT_RU, WAIT_NIGHT_TEXT_RU, WAIT_TEXT_RU } from "@/server/reminders";
import { DEFAULT_OFF_TEXT } from "@/server/crm-plus";
import { usdRubRate } from "@/server/fx";
import { DEFAULT_STAR_USD, parsePrice } from "./club-price-sync";
import { z } from "zod";
import { PRICE_CURRENCIES, PRICE_MAX, PRICE_UNITS } from "./price-guide";
import {
  requireAdmin,
  requireOwner,
  requirePerm,
  hasPerm,
  permsOf,
  isOwnerId,
  sessionUser,
  verifyInitDataDetailed,
  isAdminUser,
  adminIds,
} from "@/server/telegram-auth";
import type { StaffPerm } from "./staff-perms";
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
  setSettingWithAudit,
  listSettingAudit,
  rollbackSettingAudit,
  dbAvailable,
  listLeads,
  deleteLead,
  setLeadLossReason,
  getStats,
  getProfileById,
  setProfileTop,
  type DBProfile,
  type DBLead,
  type LeadStatus,
} from "@/server/db";
import { LOSS_REASON_VALUES } from "./lead-contact";
import { deletePhotoFile, deletePhotoFiles, savePhotoDetailed } from "@/server/uploads";
import { downloadRemotePhoto } from "@/server/remote-photo";
import { changeLeadStatus, LEAD_STATUS_LABEL } from "@/server/inquiry";
import { toCsv, toXlsx } from "@/server/sheets";
import { publishBlocker } from "@/server/listings";
import { announceProfile, retractOrAlert } from "@/server/channel";
import {
  deleteReview,
  listReviews,
  REVIEW_TEXT,
  setReviewStatus,
  type DBReview,
} from "@/server/reviews";
import { uploadUrl } from "./catalog.server";
import { BRAND_KEYS, isContentSettingKey } from "./site-content";
import { PERKS_KEYS } from "@/lib/loyalty-levels";
import { MANUAL_PAYMENT_METHODS } from "@/lib/payment-methods";
import { STARS_INVOICE_MAX, STARS_PRICE_MAX, signedUploadUrl } from "@/server/club";
import { actorName, audit } from "@/server/crm";
import { CITIES } from "@/lib/cities";
import {
  addCustomProfileService,
  applyProfileServiceOverrides,
  deleteProfileServiceCatalogEntry,
  listEffectiveProfileServices,
  listProfileServiceCatalog,
  reorderProfileServiceCatalog,
  saveProfileServiceCatalog,
  setProfileServiceCopyOverride,
  updateProfileServiceCatalogEntry,
} from "@/server/profile-services";
import type { ProfileServiceDefinition } from "@/lib/profile-services";
import { ADMIN_INIT_DATA_MAX_LENGTH, adminAuthInput } from "./admin-auth.schemas";

export { ADMIN_INIT_DATA_MAX_LENGTH, adminAuthInput };

export type AdminProfile = DBProfile & { photoCount: number; cover: string | null };
export type AdminServiceDefinition = ProfileServiceDefinition;

/**
 * Photos of closed-catalogue profiles are served only with a signature, so the
 * admin panel needs signed links too, or their thumbnails come back as 404.
 */
const photoUrlFor = (isPrivate: boolean) => (isPrivate ? signedUploadUrl : uploadUrl);
export type { LeadStatus } from "@/server/db";

const ENTITY_ID = z.string().guid();
const PROFILE_LANGUAGES = z.array(z.string().max(64)).max(50);
const PROFILE_INTERESTS = z.array(z.string().max(120)).max(50);
const PROFILE_NAME = z.string().min(1).max(200);
// The owner adds cities at runtime, so the bound is a constant, not CITIES.length.
const MAX_PROFILE_CITIES = 200;
const PROFILE_CITY = z
  .string()
  .max(64)
  .refine((value) => CITIES.some((city) => city.slug === value), "unknown city");
const PROFILE_LOCATIONS = z
  .array(
    z.object({
      city_slug: PROFILE_CITY,
      is_primary: z.boolean(),
      sort_order: z.number().int().min(0).max(MAX_PROFILE_CITIES),
    }),
  )
  .min(1)
  .max(MAX_PROFILE_CITIES)
  .superRefine((locations, ctx) => {
    const cities = new Set(locations.map((location) => location.city_slug));
    if (cities.size !== locations.length)
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "duplicate city" });
    if (locations.filter((location) => location.is_primary).length !== 1)
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "one primary city required" });
  });
const PROFILE_SHORT_INTRO = z.string().max(1_000);
const PROFILE_BIO = z.string().max(10_000);
// Keep every admin entry point behind the same practical boundary as the
// Telegram verifier. This prevents oversized signed data from reaching the
// validator/handler stack and makes the limit auditable in one place.

export type AdminDenyReason =
  "no_init_data" | "bad_signature" | "expired" | "not_admin" | "no_bot_token";

export type AdminAccess =
  | {
      admin: true;
      dbReady: boolean;
      /** True for owners (ADMIN_IDS): the team, deletions and exports are theirs. */
      owner: boolean;
      /** What this admin may do (every permission for an owner). */
      perms: StaffPerm[];
      /** Signed in through the website session rather than the Mini App. */
      via: "mini_app" | "website";
    }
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
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<AdminAccess> => {
    const dbReady = dbAvailable();
    const adminsConfigured = adminIds().length > 0;
    // The website has no initData: the Telegram Login session cookie is used.
    const site = data.initData ? null : sessionUser();
    const r: ReturnType<typeof verifyInitDataDetailed> = site
      ? { ok: true, user: site, authDate: 0 }
      : verifyInitDataDetailed(data.initData);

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
    return {
      admin: true,
      dbReady,
      owner: isOwnerId(r.user.id),
      perms: permsOf(r.user.id),
      via: site ? "website" : "mini_app",
    };
  });

export const adminListProfiles = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<AdminProfile[]> => {
    requirePerm(data.initData, "profiles");
    const profiles = await listProfiles();
    const photos = await listPhotosFor(profiles.map((p) => p.id));
    return profiles.map((p) => {
      const own = photos
        .filter((ph) => ph.profile_id === p.id)
        .sort((a, b) => a.sort_order - b.sort_order);
      const cover = own[0] ? photoUrlFor(p.private)(own[0].file_name) : null;
      return { ...p, photoCount: own.length, cover };
    });
  });

// ---------- Model service formats ----------

const SERVICE_COPY = z.object({
  ru: z.string().trim().max(500),
  en: z.string().trim().max(500),
  ar: z.string().trim().max(500),
});
const SERVICE_DEFINITION = z.object({
  slug: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
  title: z.object({
    ru: z.string().trim().min(1).max(140),
    en: z.string().trim().min(1).max(140),
    ar: z.string().trim().min(1).max(140),
  }),
  description: SERVICE_COPY,
  includedWithTime: z.boolean(),
  enabled: z.boolean(),
  sortOrder: z.number().int().min(0).max(100_000),
});

export const adminListServiceCatalog = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<AdminServiceDefinition[]> => {
    // Read-only: the profile editor shows the list to whoever edits profiles.
    requirePerm(data.initData, "settings", "profiles");
    return listProfileServiceCatalog();
  });

export const adminSaveServiceCatalog = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput.extend({ services: z.array(SERVICE_DEFINITION).min(1).max(100) }).parse(d),
  )
  .handler(async ({ data }): Promise<AdminServiceDefinition[]> => {
    const actor = requirePerm(data.initData, "settings");
    try {
      const saved = await saveProfileServiceCatalog(data.services);
      await audit(actor, "profile_services_catalog_saved", `услуг: ${saved.length}`);
      return saved;
    } catch (error) {
      await audit(
        actor,
        "profile_services_catalog_save_failed",
        error instanceof Error ? error.message : "неизвестная ошибка",
      );
      throw error;
    }
  });

export const adminAddProfileService = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput
      .extend({
        title: z.string().trim().min(1).max(140),
        description: z.string().trim().max(500).optional(),
        includedWithTime: z.boolean().optional(),
        forAll: z.boolean(),
        profileId: ENTITY_ID.optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<AdminServiceDefinition> => {
    // Adding for every model changes the shared defaults; adding for the
    // profile being edited is part of editing that profile.
    const actor = data.forAll
      ? requirePerm(data.initData, "settings")
      : requirePerm(data.initData, "settings", "profiles");
    const service = await addCustomProfileService({
      title: data.title,
      description: data.description,
      includedWithTime: data.includedWithTime,
      forAll: data.forAll,
      profileId: data.profileId ?? null,
    });
    await audit(
      actor,
      "profile_service_added",
      `${service.title.ru}${data.forAll ? " (у всех)" : ""}`,
    );
    return service;
  });

const SERVICE_SLUG = z.string().regex(/^[a-z][a-z0-9-]{1,63}$/);

export const adminUpdateProfileService = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput
      .extend({
        slug: SERVICE_SLUG,
        title: z.string().trim().max(140).optional(),
        description: z.string().trim().max(500).optional(),
        includedWithTime: z.boolean().optional(),
        enabled: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<AdminServiceDefinition> => {
    const actor = requirePerm(data.initData, "settings");
    const service = await updateProfileServiceCatalogEntry(data.slug, {
      title: data.title,
      description: data.description,
      includedWithTime: data.includedWithTime,
      enabled: data.enabled,
    });
    await audit(actor, "profile_service_updated", service.title.ru);
    return service;
  });

export const adminDeleteProfileService = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ slug: SERVICE_SLUG }).parse(d))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const actor = requirePerm(data.initData, "settings");
    await deleteProfileServiceCatalogEntry(data.slug);
    await audit(actor, "profile_service_deleted", data.slug);
    return { ok: true };
  });

export const adminReorderProfileServices = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput.extend({ slugs: z.array(SERVICE_SLUG).min(1).max(100) }).parse(d),
  )
  .handler(async ({ data }): Promise<AdminServiceDefinition[]> => {
    const actor = requirePerm(data.initData, "settings");
    const catalog = await reorderProfileServiceCatalog(data.slugs);
    await audit(actor, "profile_services_reordered", `услуг: ${catalog.length}`);
    return catalog;
  });

export const adminSetProfileServiceCopy = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput
      .extend({
        profileId: ENTITY_ID,
        slug: SERVICE_SLUG,
        title: z.string().trim().max(140).optional(),
        description: z.string().trim().max(500).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const actor = requirePerm(data.initData, "profiles");
    await setProfileServiceCopyOverride(data.profileId, data.slug, {
      title: data.title,
      description: data.description,
    });
    await audit(actor, "profile_service_copy_set", `${data.slug} @ ${data.profileId}`);
    return { ok: true };
  });

export const adminListEffectiveProfileServices = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput.extend({ profileIds: z.array(ENTITY_ID).min(1).max(100) }).parse(d),
  )
  .handler(async ({ data }) => {
    requirePerm(data.initData, "profiles");
    const services = await listEffectiveProfileServices(data.profileIds);
    return Object.fromEntries(services);
  });

export const adminApplyProfileServiceOverrides = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput
      .extend({
        profileIds: z.array(ENTITY_ID).min(1).max(100),
        changes: z
          .array(
            z.object({
              slug: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
              mode: z.enum(["include", "exclude", "default"]),
            }),
          )
          .min(1)
          .max(100),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const actor = requirePerm(data.initData, "profiles");
    const detail = `${data.profileIds.length} анкет, ${data.changes.length} правил: ${data.changes
      .map((change) => `${change.slug}=${change.mode}`)
      .join(", ")}`;
    try {
      await applyProfileServiceOverrides(data);
      await audit(actor, "profile_services_overrides_applied", detail);
      return { ok: true };
    } catch (error) {
      await audit(
        actor,
        "profile_services_overrides_apply_failed",
        `${detail}; ${error instanceof Error ? error.message : "неизвестная ошибка"}`,
      );
      throw error;
    }
  });

/** Agency price guide for the companion's time; null clears it ("on request"). */
const PRICE_FIELDS_OPTIONAL = {
  price_from: z.number().int().positive().max(PRICE_MAX).nullable().optional(),
  price_currency: z.enum(PRICE_CURRENCIES).optional(),
  price_unit: z.enum(PRICE_UNITS).optional(),
};

// Shown on the public profile, so an obvious typo (17 or 1700) is refused.
const PROFILE_HEIGHT = z
  .number()
  .int("Рост: целое число сантиметров")
  .min(100, "Рост: от 100 до 250 см")
  .max(250, "Рост: от 100 до 250 см");

// The other public parameters under the name (weight, bust, measurements)
// and the owner's own lines ("Тату: нет"). Imports filled them; now the
// admin edits them too.
const PROFILE_WEIGHT = z
  .number()
  .int("Вес: целое число килограммов")
  .min(35, "Вес: от 35 до 150 кг")
  .max(150, "Вес: от 35 до 150 кг");
const PROFILE_SHORT_TEXT = z.string().trim().max(40);
const PROFILE_DETAILS = z
  .array(
    z.object({ label: z.string().trim().min(1).max(40), value: z.string().trim().min(1).max(120) }),
  )
  .max(12);

export const adminProfilePatchSchema = adminAuthInput.extend({
  id: ENTITY_ID,
  patch: z.object({
    name: PROFILE_NAME.optional(),
    age: z.number().int().min(18).max(99).optional(),
    city_slug: PROFILE_CITY.optional(),
    languages: PROFILE_LANGUAGES.optional(),
    interests: PROFILE_INTERESTS.optional(),
    short_intro: PROFILE_SHORT_INTRO.optional(),
    bio: PROFILE_BIO.optional(),
    height_cm: PROFILE_HEIGHT.nullable().optional(),
    weight_kg: PROFILE_WEIGHT.nullable().optional(),
    bust: PROFILE_SHORT_TEXT.optional(),
    measurements: PROFILE_SHORT_TEXT.optional(),
    details: PROFILE_DETAILS.optional(),
    ...PRICE_FIELDS_OPTIONAL,
    availability: z.enum(["available", "limited", "unavailable"]).optional(),
    travel_available: z.boolean().optional(),
    featured: z.boolean().optional(),
    private: z.boolean().optional(),
    owner_kind: z.enum(["model", "agency", "manager", "house"]).nullable().optional(),
    status: z.enum(["draft", "published"]).optional(),
    locations: PROFILE_LOCATIONS.optional(),
  }),
});

export const adminUpdateProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminProfilePatchSchema.parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "profiles");
    if (data.patch.status === "published") {
      const blocked = await publishBlocker(data.id);
      if (blocked) throw new Error(blocked);
    }
    const { locations, ...patch } = data.patch;
    await updateProfile(data.id, {
      ...patch,
      ...(locations
        ? {
            locations: locations.map((location) => ({
              citySlug: location.city_slug,
              primary: location.is_primary,
              order: location.sort_order,
            })),
          }
        : {}),
    });
    if (data.patch.status === "published" || data.patch.private === false)
      void announceProfile(data.id);
    // A profile moved into the closed catalogue leaves the public channel.
    if (data.patch.private === true) void retractOrAlert(data.id, "closed");
    return { ok: true as const };
  });

/**
 * One change applied to many profiles at once. Only the fields that make
 * sense in bulk are here: free-text identity (name, bio, intro, body) is
 * deliberately left out so it can never be flattened across profiles.
 */
const adminBulkPatchSchema = adminAuthInput.extend({
  ids: z.array(ENTITY_ID).min(1).max(500),
  patch: z
    .object({
      city_slug: PROFILE_CITY.optional(),
      availability: z.enum(["available", "limited", "unavailable"]).optional(),
      travel_available: z.boolean().optional(),
      featured: z.boolean().optional(),
      private: z.boolean().optional(),
      status: z.enum(["draft", "published"]).optional(),
      owner_kind: z.enum(["model", "agency", "manager", "house"]).nullable().optional(),
      ...PRICE_FIELDS_OPTIONAL,
    })
    .refine((patch) => Object.keys(patch).length > 0, "Не выбрано ни одного изменения"),
});

export type AdminBulkUpdateResult = {
  updated: number;
  failed: { id: string; error: string }[];
};

export const adminBulkUpdateProfiles = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminBulkPatchSchema.parse(d))
  .handler(async ({ data }): Promise<AdminBulkUpdateResult> => {
    const actor = requirePerm(data.initData, "profiles");
    const ids = [...new Set(data.ids)];
    const { city_slug, ...rest } = data.patch;
    // Setting the city replaces the whole location list with that one city,
    // so a bulk move never leaves a stale secondary city behind.
    const locations = city_slug ? [{ citySlug: city_slug, primary: true, order: 0 }] : undefined;
    const failed: { id: string; error: string }[] = [];
    let updated = 0;
    for (const id of ids) {
      try {
        if (rest.status === "published") {
          const blocked = await publishBlocker(id);
          if (blocked) throw new Error(blocked);
        }
        await updateProfile(id, {
          ...rest,
          ...(city_slug ? { city_slug } : {}),
          ...(locations ? { locations } : {}),
        });
        if (rest.status === "published" || rest.private === false) void announceProfile(id);
        if (rest.private === true) void retractOrAlert(id, "closed");
        updated++;
      } catch (error) {
        failed.push({ id, error: error instanceof Error ? error.message : "неизвестная ошибка" });
      }
    }
    await audit(
      actor,
      "profiles_bulk_updated",
      `анкет: ${updated}/${ids.length}; поля: ${Object.keys(data.patch).join(", ")}${
        failed.length ? `; ошибок: ${failed.length}` : ""
      }`,
    );
    return { updated, failed };
  });

export const adminDeleteProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ id: ENTITY_ID }).parse(d))
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    await retractOrAlert(data.id, "deleted");
    await deletePhotoFiles(await deleteProfile(data.id));
    return { ok: true as const };
  });

export const adminGetSettings = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<Record<string, string>> => {
    const user = requirePerm(data.initData, "settings", "texts");
    const all = await getSettings();
    if (hasPerm(user.id, "settings")) return all;
    // Texts only: never hand out prices, contacts or payment details.
    return Object.fromEntries(Object.entries(all).filter(([k]) => isContentSettingKey(k)));
  });

const settingValues = z
  .record(z.string().max(128), z.string().max(16_384))
  .refine((values) => Object.keys(values).length <= 400, "Слишком много настроек");

export const adminSettingsInputSchema = adminAuthInput
  .extend({ values: settingValues })
  .superRefine((data, ctx) => {
    const raw = data.values[TRUSTED_MANAGERS_KEY];
    if (raw === undefined) return;
    try {
      normalizeTrustedManagers(raw);
    } catch (e) {
      ctx.addIssue({
        code: "custom",
        path: ["values", TRUSTED_MANAGERS_KEY],
        message: (e as Error).message,
      });
    }
  });

// Payment details of every manual method (bank card, each wallet) stay masked.
const SENSITIVE_SETTING_KEYS = new Set<string>(
  MANUAL_PAYMENT_METHODS.map((m) => `club_payment_${m}_details`),
);

export type AdminSettingsPreviewChange = {
  key: string;
  before: string;
  after: string;
  sensitive: boolean;
};

export type AdminSettingsPreview = {
  changes: AdminSettingsPreviewChange[];
  changedCount: number;
};

const previewValue = (key: string, value: string | undefined): string => {
  if (!value) return "—";
  return SENSITIVE_SETTING_KEYS.has(key) ? `•••• (${value.length} симв.)` : value;
};

/** Pure, redacted diff used by the admin confirmation step. */
export function previewAdminSettings(
  current: Record<string, string>,
  proposed: Record<string, string>,
): AdminSettingsPreview {
  const keys = Object.keys(proposed)
    .filter((key) => (SETTING_KEYS as readonly string[]).includes(key) || isContentSettingKey(key))
    .sort();
  const changes = keys
    .filter((key) => (current[key] ?? "") !== proposed[key])
    .map((key) => ({
      key,
      before: previewValue(key, current[key]),
      after: previewValue(key, proposed[key]),
      sensitive: SENSITIVE_SETTING_KEYS.has(key),
    }));
  return { changes, changedCount: changes.length };
}

export const adminPreviewSettings = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminSettingsInputSchema.parse(d))
  .handler(async ({ data }): Promise<AdminSettingsPreview> => {
    const user = requirePerm(data.initData, "settings", "texts");
    // Texts-only managers see the "before" of texts only, as in adminGetSettings:
    // otherwise naming any key here would read its current value back.
    const values = hasPerm(user.id, "settings")
      ? data.values
      : Object.fromEntries(Object.entries(data.values).filter(([k]) => isContentSettingKey(k)));
    return previewAdminSettings(await getSettings(), values);
  });

const STAR_PRICE_KEYS = ["club_price_forever", "club_price_city_forever"] as const;

export type AdminClubRates = {
  /** Dollars per Star used for the price conversion. */
  starUsd: number;
  /** Roubles per dollar used for the conversion; null when unknown. */
  usdRub: number | null;
  /** The Central Bank rate and its date, for reference; null when unreachable. */
  cbr: { value: number; date: string } | null;
  /** Telegram's limit for one Stars invoice: a dearer plan is paid in several. */
  starsMax: number;
};

/** Rates for keeping the closed-catalogue prices in Stars, USDT and roubles in step. */
export const adminClubRates = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<AdminClubRates> => {
    requirePerm(data.initData, "settings");
    const settings = await getSettings();
    const cbr = await usdRubRate();
    return {
      starUsd: parsePrice(settings.club_star_usd) ?? DEFAULT_STAR_USD,
      usdRub: parsePrice(settings.club_usd_rub) ?? cbr?.value ?? null,
      cbr,
      starsMax: STARS_INVOICE_MAX,
    };
  });

export const adminSetSettings = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminSettingsInputSchema.parse(d))
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "settings", "texts");
    const settings = hasPerm(user.id, "settings");
    const texts = hasPerm(user.id, "texts");
    const audienceChannel = data.values.audience_alert_channel?.trim();
    if (audienceChannel && audienceChannel !== "-" && !channelChatId(audienceChannel))
      throw new Error("Канал уведомлений: укажите @username или ID -100…");
    const timesError = autopostTimesError(data.values.ai_staff_post_times);
    if (timesError) throw new Error(timesError);
    // A Stars price the bot can't use would silently fall back to the default
    // and stop matching USDT and roubles: refuse it instead.
    for (const k of STAR_PRICE_KEYS) {
      const v = data.values[k]?.trim();
      if (v && !(/^\d{1,8}$/.test(v) && Number(v) > 0 && Number(v) <= STARS_PRICE_MAX))
        throw new Error("Цена в звёздах — целое число от 1 до 10 000 000");
    }
    // Payment details decide where guests send money: only an owner changes them.
    // The settings form sends every field, so unchanged details pass through.
    const owner = isOwnerId(user.id);
    const current = owner ? {} : await getSettings();
    const trusted = data.values[TRUSTED_MANAGERS_KEY];
    if (trusted !== undefined) {
      if (!owner && trusted !== (current[TRUSTED_MANAGERS_KEY] ?? ""))
        throw new Error("Доверенные контакты может менять только владелец");
      data.values[TRUSTED_MANAGERS_KEY] = normalizeTrustedManagers(trusted);
    }
    for (const [k, v] of Object.entries(data.values)) {
      if (SENSITIVE_SETTING_KEYS.has(k) && !owner) {
        if ((current[k] ?? "").trim() === v.trim()) continue;
        throw new Error("Реквизиты оплаты может менять только владелец");
      }
    }
    for (const [k, v] of Object.entries(data.values)) {
      if (SENSITIVE_SETTING_KEYS.has(k) && !owner) continue;
      if (k === TRUSTED_MANAGERS_KEY && !owner) continue;
      if (
        ((SETTING_KEYS as readonly string[]).includes(k) && settings) ||
        (isContentSettingKey(k) && texts)
      )
        await setSettingWithAudit(k, v, actorName(user), "admin settings update");
    }
    return { ok: true as const };
  });

const redactSettingAuditValue = (key: string, value: string | null): string => {
  if (value == null) return "—";
  if (SENSITIVE_SETTING_KEYS.has(key)) return `•••• (${value.length} симв.)`;
  return value.length > 240 ? `${value.slice(0, 240)}…` : value;
};

export type AdminSettingAudit = {
  id: string;
  key: string;
  before: string;
  after: string;
  actor: string;
  reason: string;
  createdAt: string;
};

export const adminListSettingAudit = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<AdminSettingAudit[]> => {
    requireOwner(data.initData);
    const rows = await listSettingAudit(80);
    return rows.map((row) => ({
      id: row.id,
      key: row.setting_key,
      before: redactSettingAuditValue(row.setting_key, row.before_value),
      after: redactSettingAuditValue(row.setting_key, row.after_value),
      actor: row.actor,
      reason: row.reason,
      createdAt: row.created_at,
    }));
  });

export const adminRollbackSetting = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput
      .extend({ id: z.string().regex(/^\d+$/), reason: z.string().trim().min(3).max(300) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const owner = requireOwner(data.initData);
    const result = await rollbackSettingAudit(data.id, actorName(owner), data.reason);
    return { ok: true as const, key: result.key };
  });

// ---------- Top placement and the info channel ----------

export const adminSetTop = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput.extend({ id: ENTITY_ID, days: z.number().int().min(0).max(90) }).parse(d),
  )
  .handler(async ({ data }) => {
    requirePerm(data.initData, "profiles");
    await setProfileTop(data.id, data.days);
    return { ok: true as const };
  });

export const adminAnnounceProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ id: ENTITY_ID }).parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    requirePerm(data.initData, "profiles");
    return { ok: await announceProfile(data.id) };
  });

// ---------- Guest reviews ----------

export type AdminReview = DBReview;

export const adminListReviews = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<AdminReview[]> => {
    requirePerm(data.initData, "moderation");
    if (!dbAvailable()) return [];
    return await listReviews();
  });

export const adminSetReviewStatus = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput
      .extend({ id: ENTITY_ID, status: z.enum(["pending", "approved", "rejected"]) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation");
    await setReviewStatus(data.id, data.status);
    return { ok: true as const };
  });

export const adminDeleteReview = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ id: ENTITY_ID }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation");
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
  /** In progress past the meeting date with no outcome marked. */
  leadsNoOutcome?: number;
};

export const adminStats = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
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

export const adminCreateProfileSchema = adminAuthInput.extend({
  profile: z.object({
    name: PROFILE_NAME,
    age: z.number().int().min(18).max(99),
    city_slug: PROFILE_CITY,
    languages: PROFILE_LANGUAGES.default([]),
    interests: PROFILE_INTERESTS.default([]),
    short_intro: PROFILE_SHORT_INTRO.default(""),
    bio: PROFILE_BIO.default(""),
    height_cm: PROFILE_HEIGHT.nullable().default(null),
    weight_kg: PROFILE_WEIGHT.nullable().default(null),
    bust: PROFILE_SHORT_TEXT.default(""),
    measurements: PROFILE_SHORT_TEXT.default(""),
    details: PROFILE_DETAILS.default([]),
    ...PRICE_FIELDS_OPTIONAL,
    availability: z.enum(["available", "limited", "unavailable"]).default("available"),
    travel_available: z.boolean().default(true),
    featured: z.boolean().default(false),
    owner_kind: z.enum(["model", "agency", "manager", "house"]).nullable().default(null),
    status: z.enum(["draft", "published"]).default("draft"),
    locations: PROFILE_LOCATIONS.optional(),
  }),
});

export const adminCreateProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminCreateProfileSchema.parse(d))
  .handler(async ({ data }): Promise<{ id: string }> => {
    requirePerm(data.initData, "profiles");
    const { locations, ...profile } = data.profile;
    const id = await insertProfile({
      ...profile,
      ...(locations
        ? {
            locations: locations.map((location) => ({
              citySlug: location.city_slug,
              primary: location.is_primary,
              order: location.sort_order,
            })),
          }
        : {}),
    });
    return { id };
  });

// ---------- Photo management ----------

export type AdminPhoto = { id: string; url: string; sort_order: number };

export const adminListPhotos = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ profileId: ENTITY_ID }).parse(d))
  .handler(async ({ data }): Promise<AdminPhoto[]> => {
    requirePerm(data.initData, "profiles");
    const [photos, profile] = await Promise.all([
      listPhotos(data.profileId),
      getProfileById(data.profileId),
    ]);
    const url = photoUrlFor(profile?.private ?? false);
    return photos.map((p) => ({ id: p.id, url: url(p.file_name), sort_order: p.sort_order }));
  });

export const adminAddPhotoUrl = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string().max(ADMIN_INIT_DATA_MAX_LENGTH),
        profileId: ENTITY_ID,
        // Only https images: no javascript:/data: links and no mixed content.
        url: z
          .string()
          .trim()
          .max(2_048)
          .url()
          .regex(/^https:\/\//i),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ id: string }> => {
    requirePerm(data.initData, "profiles");
    // Never store the external URL itself: it would be served as a permanent
    // public link even for closed-catalogue profiles. Download it (SSRF-safe),
    // strip metadata and re-encode like an upload, so it goes through the
    // signed /uploads route.
    const fetched = await downloadRemotePhoto(data.url.trim());
    if (!fetched.ok) throw new Error(`Не удалось загрузить фото по ссылке (${fetched.reason})`);
    const saved = await savePhotoDetailed(fetched.buffer);
    if (!saved.ok) throw new Error(`Файл по ссылке не принят как фото (${saved.reason})`);
    try {
      const id = await appendPhoto(data.profileId, saved.name);
      return { id };
    } catch (e) {
      await deletePhotoFile(saved.name);
      throw e;
    }
  });

// data:image/<fmt>;base64,<payload> — the formats savePhotoDetailed accepts.
// A 20 MB photo is ~27 MB of base64, so the string cap sits a little above that.
const PHOTO_DATA_URL = z
  .string()
  .max(28_000_000)
  .regex(
    /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+=*$/,
    "Ожидается изображение JPEG, PNG, WebP или GIF",
  );

/** Upload a photo file (sent from the admin as a data URL) into a profile. */
export const adminUploadPhoto = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string().max(ADMIN_INIT_DATA_MAX_LENGTH),
        profileId: ENTITY_ID,
        dataUrl: PHOTO_DATA_URL,
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ id: string }> => {
    // Same right as adding a photo by link: a manager without "profiles"
    // must not change anyone's gallery.
    requirePerm(data.initData, "profiles");
    const comma = data.dataUrl.indexOf(",");
    const mime = data.dataUrl.slice(5, data.dataUrl.indexOf(";")); // image/<fmt>
    const buffer = Buffer.from(data.dataUrl.slice(comma + 1), "base64");
    // Re-encode and strip metadata (EXIF/GPS) exactly like a forwarded photo,
    // so manual uploads also go through the signed /uploads route.
    const saved = await savePhotoDetailed(buffer, mime);
    if (!saved.ok) throw new Error(`Файл не принят как фото (${saved.reason})`);
    try {
      const id = await appendPhoto(data.profileId, saved.name);
      return { id };
    } catch (e) {
      await deletePhotoFile(saved.name);
      throw e;
    }
  });

export const adminDeletePhoto = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ photoId: ENTITY_ID }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "profiles");
    const photo = await getPhotoById(data.photoId);
    await deletePhoto(data.photoId);
    // Remove the file from disk only for locally-stored uploads (not URLs).
    if (photo && !/^https?:\/\//i.test(photo.file_name)) await deletePhotoFile(photo.file_name);
    return { ok: true as const };
  });

export const adminReorderPhotosSchema = adminAuthInput.extend({
  profileId: ENTITY_ID,
  // Duplicate ids would assign the same sort_order more than once and leave
  // the gallery order dependent on PostgreSQL's tie ordering. Reject malformed
  // or replayed drag-and-drop payloads before they reach the write transaction.
  orderedIds: z
    .array(ENTITY_ID)
    .max(1_000)
    .refine((ids) => new Set(ids).size === ids.length, "Photo ids must be unique"),
});

export const adminReorderPhotos = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminReorderPhotosSchema.parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "profiles");
    await reorderPhotos(data.profileId, data.orderedIds);
    return { ok: true as const };
  });

// ---------- Leads (inquiries) ----------

export type AdminLead = DBLead;

export const adminListLeads = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<AdminLead[]> => {
    requirePerm(data.initData, "leads");
    if (!dbAvailable()) return [];
    return await listLeads();
  });

export const adminSetLeadStatus = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string().max(ADMIN_INIT_DATA_MAX_LENGTH),
        id: ENTITY_ID,
        // "lost": closed, the request fell through.
        status: z.enum(["new", "in_progress", "closed", "lost"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    await changeLeadStatus(
      data.id,
      (data.status === "lost" ? "closed" : data.status) as LeadStatus,
      actorName(admin),
      data.status === "lost" ? "lost" : "done",
    );
    return { ok: true as const };
  });

export const adminSetLeadLossReason = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput
      .extend({ id: ENTITY_ID, reason: z.enum(LOSS_REASON_VALUES).nullable() })
      .parse(d),
  )
  .handler(async ({ data }) => {
    requirePerm(data.initData, "leads");
    if (!(await setLeadLossReason(data.id, data.reason)))
      throw new Error("Причину можно указать только у заявки «Не вышло»");
    return { ok: true as const };
  });

export const adminDeleteLead = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ id: ENTITY_ID }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "leads");
    await deleteLead(data.id);
    return { ok: true as const };
  });

const LEAD_METHOD_LABEL: Record<string, string> = {
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  phone: "Телефон",
  email: "Email",
};

// A spreadsheet export is bulk personal data, so it is capped well above any
// real base (a silent cut at the on-screen 200 would look like "all").
const LEADS_EXPORT_MAX = 50_000;

/**
 * Download all inquiries as a spreadsheet (CSV or XLSX). Contact data
 * included, so — like the client-base export — it is owner-only and written
 * to the CRM audit log.
 */
export const adminExportLeads = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput.extend({ format: z.enum(["csv", "xlsx"]).default("csv") }).parse(d),
  )
  .handler(
    async ({
      data,
    }): Promise<{ fileName: string; mime: string; base64: string | null; count: number }> => {
      const owner = requireOwner(data.initData);
      const stamp = new Date().toISOString().slice(0, 10);
      const fileName = `leads-${stamp}.${data.format}`;
      const mime =
        data.format === "xlsx"
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : "text/csv;charset=utf-8";
      if (!dbAvailable()) return { fileName, mime, base64: null, count: 0 };
      const leads = await listLeads(LEADS_EXPORT_MAX);
      const table = {
        header: [
          "Дата",
          "Имя",
          "Статус",
          "Способ связи",
          "Контакт",
          "Город",
          "Анкета",
          "Дата визита",
          "Формат",
          "Язык",
          "Комментарий",
          "Telegram ID",
          "Telegram username",
        ],
        rows: leads.map((l) => [
          new Date(l.created_at).toISOString(),
          l.name ?? "",
          LEAD_STATUS_LABEL[l.status] ?? l.status,
          LEAD_METHOD_LABEL[l.method] ?? l.method ?? "",
          l.contact ?? "",
          l.city ?? "",
          l.profile_name ?? "",
          l.date ?? "",
          l.duration ?? "",
          l.language ?? "",
          l.notes ?? "",
          l.tg_user_id != null ? String(l.tg_user_id) : "",
          l.tg_username ? "@" + l.tg_username : "",
        ]),
      };
      const bytes =
        data.format === "xlsx" ? toXlsx(table, "Заявки") : new TextEncoder().encode(toCsv(table));
      await audit(
        owner,
        "export_leads",
        `${data.format.toUpperCase()}, заявок: ${table.rows.length}`,
      );
      return {
        fileName,
        mime,
        base64: Buffer.from(bytes).toString("base64"),
        count: table.rows.length,
      };
    },
  );

// All owner-editable settings keys (contacts + moderation/source controls).
export const SETTING_KEYS = [
  TRUSTED_MANAGERS_KEY,
  "telegram",
  "whatsapp",
  "email",
  "phone",
  "hours",
  "source_channel", // if set, bot accepts profile forwards only from this channel
  "info_channel", // public channel where newly published profiles are announced
  "audience_alert_channel", // service channel for new bot users and channel subscribers
  // Manager-confirmed payment methods for the paid private catalogue.
  "club_payment_rub_details",
  "club_payment_crypto_details",
  "club_price_rub_all_forever",
  "club_price_rub_city_forever",
  "club_price_crypto_all_forever",
  "club_price_crypto_city_forever",
  // Stars prices (also /set in the bot) and the rates that keep Stars, USDT
  // and roubles in step in the admin: dollars per Star, roubles per dollar
  // (empty = the Central Bank rate).
  "club_price_forever",
  "club_price_city_forever",
  "club_star_usd",
  "club_usd_rub",
  // USDT/USDC are billed in dollars 1:1; BTC/ETH by the live rate from the same price.
  "club_price_usd_all_forever",
  "club_price_usd_city_forever",
  "club_payment_usdt_details",
  "club_payment_usdc_details",
  "club_payment_btc_details",
  "club_payment_eth_details",
  ...BRAND_KEYS, // brand name and taglines shown across the site
  ...PERKS_KEYS, // perks of each guest status (Russian; other languages keep defaults)
] as const;

// ---------- automatic messages to guests («Автосообщения») ----------

export type AdminAutoMessages = {
  texts: { key: EditableTextKey; value: string; defaultText: string }[];
  toggles: { key: ToggleKey; enabled: boolean }[];
  /** Working hours from the settings: what {часы} turns into. */
  hours: string;
};

const AUTO_DEFAULTS: Record<EditableTextKey, string> = {
  received: CLIENT_TEXT.received.ru,
  price_requested: CLIENT_TEXT.price_requested.ru,
  in_progress: CLIENT_TEXT.in_progress.ru,
  lost: CLIENT_TEXT.lost.ru,
  closed: CLIENT_TEXT.closed.ru,
  eve: EVE_TEXT_RU,
  wait: WAIT_TEXT_RU,
  wait_night: WAIT_NIGHT_TEXT_RU,
  rebook: REBOOK_TEXT_RU,
  review_invite: REVIEW_TEXT.invite.ru,
  offhours: DEFAULT_OFF_TEXT,
};

export const adminAutoMessages = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<AdminAutoMessages> => {
    requirePerm(data.initData, "settings");
    const s = dbAvailable() ? await getSettings() : {};
    return {
      texts: EDITABLE_TEXT_KEYS.map((key) => ({
        key,
        value: s[textSettingKey(key)]?.trim() ?? "",
        defaultText: AUTO_DEFAULTS[key],
      })),
      toggles: TOGGLE_KEYS.map((key) => ({ key, enabled: (s[key] ?? "").trim() !== "0" })),
      hours: s.hours?.trim() ?? "",
    };
  });

export const adminSaveAutoMessage = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput
      .extend({
        change: z.union([
          z.object({ text: z.enum(EDITABLE_TEXT_KEYS), value: z.string().max(1500) }),
          z.object({ toggle: z.enum(TOGGLE_KEYS), enabled: z.boolean() }),
        ]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "settings");
    if (!dbAvailable()) throw new Error("База данных не подключена");
    const c = data.change;
    if ("text" in c) {
      // An empty text (or the default one) brings the standard message back.
      const value = c.value.trim() === AUTO_DEFAULTS[c.text] ? "" : c.value.trim();
      await setSettingWithAudit(
        textSettingKey(c.text),
        value,
        actorName(user),
        "auto message text",
      );
      dropAutoTexts();
    } else {
      await setSettingWithAudit(
        c.toggle,
        c.enabled ? "1" : "0",
        actorName(user),
        "auto message switch",
      );
    }
    return { ok: true };
  });
