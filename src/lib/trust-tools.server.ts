import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requirePerm } from "@/server/telegram-auth";
import { actorName } from "@/server/crm";
import { findPhotoMatches, markPhotoMatchOk, resetUniqueCache } from "@/server/photo-hash";
import {
  AGE_DOCS,
  complianceOverview,
  confirmComplianceMany,
  setAgeCheck,
  setConsent,
  type AgeDoc,
} from "@/server/compliance";
import { pendingVideoChecks } from "@/server/video-check";
import { photoSubmissions, reviewPhotoSubmission } from "@/server/studio";
import { getInsights } from "@/server/insights";
import { escapeHtml } from "@/server/inquiry";
import { sendToGuest } from "@/server/guest-message";
import { Api } from "grammy";
import { signedUploadUrl } from "@/server/club";

// The managers' side of the trust tools: photo matches, age and consent
// records, video checks and photos models sent from their cabinet, plus the
// owner's insights. Moderation rights for the first, stats for the last.

const auth = z.object({ initData: z.string().max(16_384).default("") });
const uuid = z.string().guid();

export const adminPhotoMatches = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation", "profiles");
    const matches = await findPhotoMatches(100);
    const view = (p: (typeof matches)[number]["a"]) => ({
      photoId: p.photoId,
      profileId: p.profileId,
      profileName: p.profileName,
      url: signedUploadUrl(p.fileName),
    });
    return {
      matches: matches.map((m) => ({
        key: m.key,
        distance: m.distance,
        a: view(m.a),
        b: view(m.b),
      })),
    };
  });

export const adminPhotoMatchOk = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth.extend({ key: z.string().regex(/^[0-9a-f-]{36}:[0-9a-f-]{36}$/) }).parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation", "profiles");
    await markPhotoMatchOk(data.key, actorName(admin));
    resetUniqueCache();
    return { ok: true as const };
  });

export const adminCompliance = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation", "profiles");
    return { rows: await complianceOverview() };
  });

export const adminSetAgeCheck = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth.extend({ profileId: uuid, doc: z.enum(AGE_DOCS).nullable() }).parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation", "profiles");
    await setAgeCheck(data.profileId, data.doc as AgeDoc | null, actorName(admin));
    return { ok: true as const };
  });

export const adminSetConsent = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ profileId: uuid, on: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation", "profiles");
    await setConsent(data.profileId, data.on, actorName(admin));
    return { ok: true as const };
  });

export const adminBulkConfirmCompliance = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth.extend({ profileIds: z.array(uuid).min(1).max(500), doc: z.enum(AGE_DOCS) }).parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation", "profiles");
    const updated = await confirmComplianceMany(
      data.profileIds,
      data.doc as AgeDoc,
      actorName(admin),
    );
    return { updated };
  });

export const adminVideoChecks = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation");
    // The video itself is in the managers' bot chat (Telegram files are never
    // linked from the site: the link would carry the bot token).
    return {
      checks: (await pendingVideoChecks()).map((c) => ({
        id: c.id,
        profileId: c.profileId,
        profileName: c.profileName,
        code: c.code,
        submittedAt: c.submittedAt,
      })),
    };
  });

export const adminPhotoSubmissions = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation", "profiles");
    const items = await photoSubmissions({ status: "pending" });
    return {
      items: items.map((i) => ({
        id: i.id,
        profileId: i.profileId,
        profileName: i.profileName,
        createdAt: i.createdAt,
        url: signedUploadUrl(i.fileName),
      })),
    };
  });

export const adminReviewPhotoSubmission = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ id: uuid, approve: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation", "profiles");
    const sub = await reviewPhotoSubmission(data.id, data.approve, actorName(admin));
    if (!sub) return { ok: false as const };
    const token = process.env.BOT_TOKEN?.trim();
    const to = sub.tgUserId;
    if (token && to) {
      await sendToGuest(
        new Api(token),
        to,
        data.approve
          ? `✅ Новое фото добавлено в анкету «${escapeHtml(sub.profileName)}».`
          : `Фото для анкеты «${escapeHtml(sub.profileName)}» не прошло модерацию. Пришлите другое, ` +
              "чёткое и без надписей, из кабинета модели.",
        { parse_mode: "HTML" },
      ).catch(() => undefined);
    }
    return { ok: true as const };
  });

export const adminInsights = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ days: z.number().int().min(1).max(365) }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "stats");
    return await getInsights(data.days);
  });
