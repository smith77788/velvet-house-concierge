import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readPublicTrustPassport, readTrustPassport } from "@/server/trust-passport";
import { requirePerm } from "@/server/telegram-auth";
import { actorName } from "@/server/crm";
import { AGE_DOCS, setAgeCheck, setConsent } from "@/server/compliance";
import { adminRelationshipRole, adminSetRelationship } from "@/server/trust";
import { adminSetVideoCheck } from "@/server/video-check";
import { hashMissingPhotos, resetUniqueCache } from "@/server/photo-hash";

const input = z.object({ profileId: z.string().uuid() });

/** Read-only server boundary for the document-free public Trust Passport. */
export const trustPassport = createServerFn({ method: "POST" })
  .validator((data: unknown) => input.parse(data))
  .handler(async ({ data }) => readPublicTrustPassport(data.profileId));

const adminInput = input.extend({ initData: z.string().max(16_384).default("") });

export const adminTrustPassport = createServerFn({ method: "POST" })
  .validator((data: unknown) => adminInput.parse(data))
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation");
    const [passport, relationshipRole] = await Promise.all([
      readTrustPassport(data.profileId, "admin", admin.id),
      adminRelationshipRole(data.profileId).catch(() => null),
    ]);
    return { ...passport, relationshipRole };
  });

const setCheckInput = adminInput.extend({
  kind: z.enum([
    "profile_relationship",
    "adult_status",
    "publication_consent",
    "video_presence",
    "photo_uniqueness",
  ]),
  on: z.boolean(),
  doc: z.enum(AGE_DOCS).optional(),
  role: z.enum(["owner", "agency", "manager"]).optional(),
});

export type AdminTrustCheckResult =
  { ok: true } | { ok: false; reason: "not_found" | "evidence_missing" | "doc_required" };

/** A manager confirms or revokes one item of a profile's Trust Passport. */
export const adminSetTrustCheck = createServerFn({ method: "POST" })
  .validator((data: unknown) => setCheckInput.parse(data))
  .handler(async ({ data }): Promise<AdminTrustCheckResult> => {
    const admin = requirePerm(data.initData, "moderation");
    const by = actorName(admin);
    switch (data.kind) {
      case "profile_relationship":
        return adminSetRelationship(admin.id, data.profileId, data.on, data.role);
      case "adult_status":
        if (data.on && !data.doc) return { ok: false, reason: "doc_required" };
        await setAgeCheck(data.profileId, data.on ? (data.doc ?? null) : null, by);
        return { ok: true };
      case "publication_consent":
        await setConsent(data.profileId, data.on, by);
        return { ok: true };
      case "video_presence":
        await adminSetVideoCheck(data.profileId, data.on, admin.id, by);
        return { ok: true };
      case "photo_uniqueness":
        // Uniqueness is measured, not declared: re-fingerprint the photos now.
        await hashMissingPhotos(500);
        resetUniqueCache();
        return { ok: true };
    }
  });

export type {
  TrustPassport,
  TrustPassportCheck,
  TrustPassportCheckKind,
  TrustPassportCheckStatus,
  TrustPassportReasonCode,
  TrustPassportReviewerRole,
  TrustPassportStatus,
  TrustPassportAccessScope,
  TrustPassportAuditRecord,
} from "@/server/trust-passport";
