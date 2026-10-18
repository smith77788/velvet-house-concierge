import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { resolveUser, type TgUser } from "@/server/telegram-auth";
import { dbAvailable } from "@/server/db";
import {
  MAX_PENDING_PHOTOS,
  canManageProfile,
  managedProfiles,
  photoSubmissions,
  studioChats,
  studioStats,
  submitPhoto,
  studioAvailabilityKey,
  studioAuditEvents,
  studioProfileKey,
  updateStudioProfile,
  updateStudioAvailability,
  type PhotoSubmission,
  type StudioChat,
  type StudioProfile,
  type StudioProfileUpdateInput,
  type StudioStats,
} from "@/server/studio";
import { getBusyDays } from "@/server/calendar";
import { latestVideoCheck, VIDEO_FRESH_DAYS } from "@/server/video-check";
import { complianceFor } from "@/server/compliance";
import { escapeHtml, notifyAdmins } from "@/server/inquiry";
import { getBotStatus } from "@/bot/status";
import { fixedWindowLimiter } from "./rate-limit";
import { allowDistributedRateLimit } from "@/server/distributed-rate-limit";

// The model's cabinet in the Mini App (see src/server/studio.ts).

const auth = z.object({ initData: z.string().max(16_384).default("") });
const uuid = z.string().uuid();
const idempotencyKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/);

function currentUser(initData: string): TgUser | null {
  return resolveUser(initData);
}

export type StudioDetails = {
  profile: StudioProfile;
  stats: StudioStats;
  chats: StudioChat[];
  busyDays: string[];
  photos: PhotoSubmission[];
  audit: import("@/server/studio").StudioAuditEvent[];
  maxPendingPhotos: number;
  video: { status: string; at: string | null } | null;
  videoFreshDays: number;
  ageChecked: boolean;
  consent: boolean;
};

export type StudioState =
  | { ok: false; reason: "signin" | "none" | "unavailable"; botUsername: string | null }
  | {
      ok: true;
      profiles: StudioProfile[];
      details: StudioDetails;
      botUsername: string | null;
    };

export const studioGet = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ profileId: uuid.optional() }).parse(d))
  .handler(async ({ data }): Promise<StudioState> => {
    const botUsername = getBotStatus().username;
    const u = currentUser(data.initData);
    if (!u) return { ok: false, reason: "signin", botUsername };
    if (!dbAvailable()) return { ok: false, reason: "unavailable", botUsername };
    const profiles = await managedProfiles(u.id);
    const profile = profiles.find((p) => p.id === data.profileId) ?? profiles[0];
    if (!profile) return { ok: false, reason: "none", botUsername };
    const [stats, chats, busyDays, photos, audit, video, compliance] = await Promise.all([
      studioStats(profile.id),
      studioChats(profile.id),
      getBusyDays(profile.id, false),
      photoSubmissions({ profileId: profile.id }, 20),
      studioAuditEvents(u.id, profile.id, 40),
      latestVideoCheck(profile.id),
      complianceFor([profile.id]),
    ]);
    const c = compliance.get(profile.id);
    return {
      ok: true,
      profiles,
      botUsername,
      details: {
        profile,
        stats,
        chats,
        busyDays,
        photos,
        audit,
        maxPendingPhotos: MAX_PENDING_PHOTOS,
        video: video
          ? { status: video.status, at: video.reviewedAt ?? video.submittedAt ?? video.createdAt }
          : null,
        videoFreshDays: VIDEO_FRESH_DAYS,
        ageChecked: !!c?.ageCheckedAt,
        consent: !!c?.consentAt,
      },
    };
  });

const studioLocation = z.object({
  citySlug: z.string().trim().min(1).max(64),
  primary: z.boolean(),
  order: z.number().int().min(0).max(200),
});

export const studioUpdateProfile = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        profileId: uuid,
        availability: z.enum(["available", "limited", "unavailable"]),
        travelAvailable: z.boolean(),
        locations: z.array(studioLocation).min(1).max(50),
        expectedUpdatedAt: z.string().datetime().nullable().optional(),
        idempotencyKey: idempotencyKey.optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = currentUser(data.initData);
    if (!u) throw new Error("FORBIDDEN");
    const input: StudioProfileUpdateInput = {
      availability: data.availability,
      travelAvailable: data.travelAvailable,
      locations: data.locations.map((location) => ({
        citySlug: location.citySlug,
        primary: location.primary,
        order: location.order,
      })),
      expectedUpdatedAt: data.expectedUpdatedAt ?? null,
    };
    return await updateStudioProfile(
      u.id,
      data.profileId,
      input,
      data.idempotencyKey ?? studioProfileKey(data.profileId, input),
    );
  });

const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const studioSetBusy = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        profileId: uuid,
        busy: z.array(dayKey).max(100).default([]),
        free: z.array(dayKey).max(100).default([]),
        idempotencyKey: idempotencyKey.optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = currentUser(data.initData);
    if (!u || !(await canManageProfile(u.id, data.profileId))) throw new Error("FORBIDDEN");
    if (data.idempotencyKey) {
      return await updateStudioAvailability(
        u.id,
        data.profileId,
        { busy: data.busy, free: data.free },
        data.idempotencyKey,
      );
    }
    const key = studioAvailabilityKey(data.profileId, { busy: data.busy, free: data.free });
    return await updateStudioAvailability(
      u.id,
      data.profileId,
      { busy: data.busy, free: data.free },
      key,
    );
  });

/** Six photos a minute per person: plenty for a real update, nothing for a flood. */
const photoLimiter = fixedWindowLimiter({ windowMs: 60_000, max: 6, maxKeys: 5_000 });

async function allowPhotoDistributed(key: string): Promise<boolean> {
  if (!photoLimiter(key)) return false;
  return allowDistributedRateLimit("studio-photo", key, { windowMs: 60_000, max: 6 });
}

const PHOTO_ERRORS: Record<string, string> = {
  too_many: "Уже ждут проверки несколько фото. Дождитесь решения менеджера.",
  "too-large": "Фото слишком большое.",
  "unsupported-mime": "Этот формат не поддерживается. Пришлите JPG, PNG или WebP.",
  "unsupported-format": "Этот формат не поддерживается. Пришлите JPG, PNG или WebP.",
  animated: "Анимированные изображения не подходят.",
  "invalid-dimensions": "Фото слишком маленькое или слишком вытянутое.",
};

export const studioSubmitPhoto = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        profileId: uuid,
        // A JPEG the app already shrank to at most 2560 px on its long side.
        image: z
          .string()
          .max(12_000_000)
          .regex(/^[A-Za-z0-9+/=]+$/),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const u = currentUser(data.initData);
    if (!u || !(await canManageProfile(u.id, data.profileId))) {
      return { ok: false, error: "Нет доступа к этой анкете." };
    }
    if (!(await allowPhotoDistributed(String(u.id)))) {
      return { ok: false, error: "Слишком много фото подряд. Попробуйте через минуту." };
    }
    const res = await submitPhoto(u.id, data.profileId, Buffer.from(data.image, "base64"));
    if (!res.ok) {
      return { ok: false, error: PHOTO_ERRORS[res.reason] ?? "Не удалось сохранить фото." };
    }
    const app = process.env.WEBAPP_URL?.trim().replace(/\/+$/, "");
    await notifyAdmins(
      `🖼 Новое фото на проверку для анкеты «${escapeHtml(res.submission.profileName)}» ` +
        `из кабинета модели.` +
        (app ? `\nПроверить: ${app}/admin?tab=trust` : "\nАдминка → Доверие → Фото от моделей."),
    ).catch(() => undefined);
    return { ok: true };
  });
