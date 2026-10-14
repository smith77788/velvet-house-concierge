import { dbAvailable, sql } from "./db";
import { complianceFor } from "./compliance";
import { uniquePhotoFlags, ensurePhotoHashSchema } from "./photo-hash";
import { latestVideoCheck, VIDEO_FRESH_DAYS } from "./video-check";
import { listPublicTrust, type PublicTrust } from "./trust";
import type { TrustRole, TrustStatus } from "@/lib/trust-policy";

/** Publicly safe roles. Never expose a reviewer account or Telegram id. */
export type TrustPassportReviewerRole = "trust_team" | "moderator" | "system";

export type TrustPassportCheckKind =
  | "profile_relationship"
  | "adult_status"
  | "publication_consent"
  | "video_presence"
  | "photo_uniqueness";

export type TrustPassportCheckStatus =
  "confirmed" | "pending" | "expired" | "revoked" | "unavailable";

/** Stable, privacy-safe explanations suitable for a client-facing contract. */
export type TrustPassportReasonCode =
  | "relationship_reviewed"
  | "adult_status_confirmed"
  | "consent_recorded"
  | "video_reviewed"
  | "photo_uniqueness_checked"
  | "review_pending"
  | "check_expired"
  | "consent_withdrawn"
  | "photo_match_found"
  | "evidence_unavailable";

export type TrustPassportCheck = {
  kind: TrustPassportCheckKind;
  status: TrustPassportCheckStatus;
  checkedAt: string | null;
  expiresAt: string | null;
  reviewerRole: TrustPassportReviewerRole | null;
  reasons: TrustPassportReasonCode[];
};

export type TrustPassportStatus =
  "verified" | "partial" | "pending" | "expired" | "revoked" | "unverified";

export type TrustPassport = {
  version: "trust-passport-v1";
  profileId: string;
  status: TrustPassportStatus;
  checks: TrustPassportCheck[];
  generatedAt: string;
  /** A review signal is not a guarantee of identity, safety, or behaviour. */
  disclaimer: "review_signal_only";
};

export type TrustPassportInput = {
  profileId: string;
  now?: Date | string | number;
  relationship?: {
    status: TrustStatus;
    role: TrustRole | null;
    reviewedAt: string | null;
    validUntil: string | null;
    revokedAt?: string | null;
  };
  adultStatus?: {
    checkedAt: string | null;
    expiresAt?: string | null;
    revokedAt?: string | null;
  };
  publicationConsent?: {
    active: boolean;
    checkedAt: string | null;
    expiresAt?: string | null;
    revokedAt?: string | null;
  };
  video?: {
    status: "approved" | "pending" | "awaiting" | "rejected";
    checkedAt: string | null;
    expiresAt?: string | null;
  };
  photoUniqueness?: {
    unique: boolean;
    checkedAt: string | null;
    expiresAt?: string | null;
  };
};

const REVIEWER: Record<"review" | "photo", TrustPassportReviewerRole> = {
  review: "trust_team",
  photo: "system",
};

function timestamp(value: Date | string | number | null | undefined): number | null {
  if (value == null) return null;
  const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function iso(value: string | null | undefined): string | null {
  const parsed = timestamp(value);
  return parsed === null ? null : new Date(parsed).toISOString();
}

function expiryStatus(
  checkedAt: string | null,
  expiresAt: string | null | undefined,
  now: number,
  reviewerRole: TrustPassportReviewerRole | null,
  confirmedReason: TrustPassportReasonCode,
  revokedReason: TrustPassportReasonCode = "evidence_unavailable",
): Pick<TrustPassportCheck, "status" | "reasons"> {
  const checked = timestamp(checkedAt);
  if (checked === null) {
    return { status: "unavailable", reasons: ["evidence_unavailable"] };
  }
  if (checked > now) {
    return { status: "pending", reasons: ["review_pending"] };
  }
  const expiry = timestamp(expiresAt);
  if (expiry !== null && expiry <= now) {
    return { status: "expired", reasons: ["check_expired"] };
  }
  // Keep the parameter in the helper's contract so callers cannot accidentally
  // add a reviewer-specific public reason in the future.
  void reviewerRole;
  void revokedReason;
  return { status: "confirmed", reasons: [confirmedReason] };
}

function relationshipCheck(
  source: TrustPassportInput["relationship"],
  now: number,
): TrustPassportCheck {
  const checkedAt = iso(source?.reviewedAt);
  const expiresAt = iso(source?.validUntil);
  if (!source) {
    return {
      kind: "profile_relationship",
      status: "unavailable",
      checkedAt: null,
      expiresAt: null,
      reviewerRole: null,
      reasons: ["evidence_unavailable"],
    };
  }
  if (source.revokedAt) {
    return {
      kind: "profile_relationship",
      status: "revoked",
      checkedAt,
      expiresAt,
      reviewerRole: REVIEWER.review,
      reasons: ["consent_withdrawn"],
    };
  }
  if (source.status === "pending" || source.status === "reverification") {
    return {
      kind: "profile_relationship",
      status: "pending",
      checkedAt,
      expiresAt,
      reviewerRole: REVIEWER.review,
      reasons: ["review_pending"],
    };
  }
  if (source.status === "rejected") {
    return {
      kind: "profile_relationship",
      status: "revoked",
      checkedAt,
      expiresAt,
      reviewerRole: REVIEWER.review,
      reasons: ["evidence_unavailable"],
    };
  }
  if (source.status !== "verified") {
    return {
      kind: "profile_relationship",
      status: "unavailable",
      checkedAt,
      expiresAt,
      reviewerRole: null,
      reasons: ["evidence_unavailable"],
    };
  }
  const state = expiryStatus(
    source.reviewedAt,
    source.validUntil,
    now,
    REVIEWER.review,
    "relationship_reviewed",
  );
  return {
    kind: "profile_relationship",
    ...state,
    checkedAt,
    expiresAt,
    reviewerRole: REVIEWER.review,
  };
}

function evidenceCheck(
  kind: "adult_status" | "publication_consent" | "video_presence" | "photo_uniqueness",
  checkedAt: string | null,
  expiresAt: string | null | undefined,
  now: number,
  reviewerRole: TrustPassportReviewerRole,
  confirmedReason: TrustPassportReasonCode,
  revokedAt?: string | null,
  revokedReason: TrustPassportReasonCode = "evidence_unavailable",
): TrustPassportCheck {
  const state = expiryStatus(
    checkedAt,
    expiresAt,
    now,
    reviewerRole,
    confirmedReason,
    revokedReason,
  );
  return {
    kind,
    ...state,
    checkedAt: iso(checkedAt),
    expiresAt: iso(expiresAt),
    reviewerRole: revokedAt ? reviewerRole : state.status === "unavailable" ? null : reviewerRole,
    reasons: revokedAt ? [revokedReason] : state.reasons,
    status: revokedAt ? "revoked" : state.status,
  };
}

/**
 * Build the public passport from already-normalized evidence.
 * This function is deliberately pure so expiry and revocation behaviour can
 * be tested without a database and so no document can enter the response.
 */
export function buildTrustPassport(input: TrustPassportInput): TrustPassport {
  const nowValue = timestamp(input.now ?? Date.now()) ?? Date.now();
  const checks: TrustPassportCheck[] = [
    relationshipCheck(input.relationship, nowValue),
    evidenceCheck(
      "adult_status",
      input.adultStatus?.checkedAt ?? null,
      input.adultStatus?.expiresAt,
      nowValue,
      REVIEWER.review,
      "adult_status_confirmed",
      input.adultStatus?.revokedAt,
      "evidence_unavailable",
    ),
    evidenceCheck(
      "publication_consent",
      input.publicationConsent?.checkedAt ?? null,
      input.publicationConsent?.expiresAt,
      nowValue,
      REVIEWER.review,
      "consent_recorded",
      input.publicationConsent?.revokedAt ??
        (input.publicationConsent && !input.publicationConsent.active ? "revoked" : null),
      "consent_withdrawn",
    ),
    input.video?.status === "rejected"
      ? {
          kind: "video_presence",
          status: "revoked",
          checkedAt: iso(input.video.checkedAt),
          expiresAt: iso(input.video.expiresAt),
          reviewerRole: REVIEWER.review,
          reasons: ["evidence_unavailable"],
        }
      : input.video?.status === "pending" || input.video?.status === "awaiting"
        ? {
            kind: "video_presence",
            status: "pending",
            checkedAt: iso(input.video.checkedAt),
            expiresAt: iso(input.video.expiresAt),
            reviewerRole: REVIEWER.review,
            reasons: ["review_pending"],
          }
        : evidenceCheck(
            "video_presence",
            input.video?.checkedAt ?? null,
            input.video?.expiresAt,
            nowValue,
            REVIEWER.review,
            "video_reviewed",
          ),
    evidenceCheck(
      "photo_uniqueness",
      input.photoUniqueness?.checkedAt ?? null,
      input.photoUniqueness?.expiresAt,
      nowValue,
      REVIEWER.photo,
      "photo_uniqueness_checked",
      input.photoUniqueness?.unique === false ? "failed" : null,
      "photo_match_found",
    ),
  ];

  const statuses = new Set(checks.map((check) => check.status));
  const allConfirmed = checks.every((check) => check.status === "confirmed");
  const hasConfirmed = checks.some((check) => check.status === "confirmed");
  const status: TrustPassportStatus = allConfirmed
    ? "verified"
    : statuses.has("revoked")
      ? "revoked"
      : statuses.has("pending")
        ? "pending"
        : hasConfirmed
          ? "partial"
          : statuses.has("expired")
            ? "expired"
            : "unverified";

  return {
    version: "trust-passport-v1",
    profileId: input.profileId,
    status,
    checks,
    generatedAt: new Date(nowValue).toISOString(),
    disclaimer: "review_signal_only",
  };
}

type PhotoCheckedRow = { checked_at: Date | string | null };

async function photoCheckedAt(profileId: string): Promise<string | null> {
  if (!dbAvailable()) return null;
  await ensurePhotoHashSchema();
  const [row] = await sql()<PhotoCheckedRow[]>`
    SELECT max(h.created_at) AS checked_at
    FROM photo_hashes h
    WHERE h.profile_id = ${profileId}`;
  return row?.checked_at ? new Date(row.checked_at).toISOString() : null;
}

/** Aggregate the existing trust sources into the public, document-free contract. */
export async function getTrustPassport(
  profileId: string,
  now = new Date(),
): Promise<TrustPassport> {
  if (!dbAvailable()) return buildTrustPassport({ profileId, now });
  const [trust, compliance, video, photos] = await Promise.all([
    listPublicTrust([profileId]).catch(() => new Map<string, PublicTrust>()),
    complianceFor([profileId]).catch(() => new Map()),
    latestVideoCheck(profileId).catch(() => null),
    uniquePhotoFlags().catch(() => new Map<string, boolean>()),
  ]);
  const currentTrust = trust.get(profileId);
  const currentCompliance = compliance.get(profileId);
  const photoUnique = photos.get(profileId);
  const videoExpiresAt = video?.reviewedAt
    ? new Date(new Date(video.reviewedAt).getTime() + VIDEO_FRESH_DAYS * 86_400_000).toISOString()
    : null;

  return buildTrustPassport({
    profileId,
    now,
    relationship: currentTrust
      ? {
          status: currentTrust.status,
          role: currentTrust.role,
          reviewedAt: currentTrust.reviewedAt ?? null,
          validUntil: currentTrust.validUntil ?? null,
        }
      : undefined,
    adultStatus: currentCompliance ? { checkedAt: currentCompliance.ageCheckedAt } : undefined,
    publicationConsent: currentCompliance
      ? { active: !!currentCompliance.consentAt, checkedAt: currentCompliance.consentAt }
      : undefined,
    video: video
      ? {
          status: video.status,
          checkedAt: video.status === "approved" ? video.reviewedAt : null,
          expiresAt: videoExpiresAt,
        }
      : undefined,
    photoUniqueness:
      photoUnique === undefined
        ? undefined
        : { unique: photoUnique, checkedAt: await photoCheckedAt(profileId) },
  });
}
