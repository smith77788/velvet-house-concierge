import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";
import { FRESH_DAYS } from "@/lib/freshness";
import { complianceFor } from "./compliance";
import { ensurePhotoHashSchema, findPhotoMatches } from "./photo-hash";
import { latestVideoCheck, VIDEO_FRESH_DAYS } from "./video-check";
import { ensureTrustSchema, listPublicTrust, type PublicTrust } from "./trust";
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
  | "check_rejected"
  | "consent_withdrawn"
  | "consent_not_recorded"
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
  /** Stable hash of the source evidence snapshot; generatedAt is excluded. */
  revision: string;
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
    rejected?: boolean;
  };
  publicationConsent?: {
    /** `false` means an explicit inactive record; omission means unknown. */
    active?: boolean;
    checkedAt: string | null;
    expiresAt?: string | null;
    revokedAt?: string | null;
    withdrawn?: boolean;
  };
  video?: {
    status: "approved" | "pending" | "awaiting" | "rejected";
    checkedAt: string | null;
    expiresAt?: string | null;
  };
  photoUniqueness?: {
    unique?: boolean;
    status?: "unique" | "match" | "unavailable";
    checkedAt: string | null;
    expiresAt?: string | null;
  };
};

/** Source-specific freshness policy. The source tables do not store these expiries. */
export const TRUST_PASSPORT_EXPIRY_DAYS = {
  adultStatus: 180,
  publicationConsent: 180,
  videoPresence: VIDEO_FRESH_DAYS,
} as const;

export type TrustPassportAccessScope = "profile" | "admin";

export type TrustPassportAuditRecord = {
  profileId: string;
  accessScope: TrustPassportAccessScope;
  actorTgUserId: number | null;
  passportStatus: TrustPassportStatus;
  passportRevision: string;
};

export const TRUST_PASSPORT_AUDIT_RETENTION_DAYS = 90;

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

export function expiryFromPolicy(
  checkedAt: string | null | undefined,
  days: number,
): string | null {
  const checked = timestamp(checkedAt);
  return checked === null ? null : new Date(checked + days * 86_400_000).toISOString();
}

function expiryStatus(
  checkedAt: string | null,
  expiresAt: string | null | undefined,
  now: number,
  confirmedReason: TrustPassportReasonCode,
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
      status: "unavailable",
      checkedAt,
      expiresAt,
      reviewerRole: null,
      reasons: ["check_rejected"],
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
  const state = expiryStatus(source.reviewedAt, source.validUntil, now, "relationship_reviewed");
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
  rejected = false,
  unavailableReason: TrustPassportReasonCode = "evidence_unavailable",
): TrustPassportCheck {
  if (revokedAt || rejected) {
    return {
      kind,
      status: revokedAt ? "revoked" : "unavailable",
      checkedAt: iso(checkedAt),
      expiresAt: iso(expiresAt),
      reviewerRole: revokedAt ? reviewerRole : null,
      reasons: [revokedAt ? revokedReason : "check_rejected"],
    };
  }
  const state = expiryStatus(checkedAt, expiresAt, now, confirmedReason);
  if (state.status === "unavailable") state.reasons = [unavailableReason];
  return {
    kind,
    ...state,
    checkedAt: iso(checkedAt),
    expiresAt: iso(expiresAt),
    reviewerRole: state.status === "unavailable" ? null : reviewerRole,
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
      input.adultStatus?.expiresAt ??
        expiryFromPolicy(input.adultStatus?.checkedAt, TRUST_PASSPORT_EXPIRY_DAYS.adultStatus),
      nowValue,
      REVIEWER.review,
      "adult_status_confirmed",
      input.adultStatus?.revokedAt,
      "evidence_unavailable",
      input.adultStatus?.rejected,
    ),
    input.publicationConsent?.active === false || input.publicationConsent?.withdrawn
      ? {
          kind: "publication_consent",
          status: "revoked",
          checkedAt: iso(input.publicationConsent.checkedAt),
          expiresAt: iso(
            input.publicationConsent.expiresAt ??
              expiryFromPolicy(
                input.publicationConsent.checkedAt,
                TRUST_PASSPORT_EXPIRY_DAYS.publicationConsent,
              ),
          ),
          reviewerRole: REVIEWER.review,
          reasons: ["consent_withdrawn" as const],
        }
      : evidenceCheck(
          "publication_consent",
          input.publicationConsent?.checkedAt ?? null,
          input.publicationConsent?.expiresAt ??
            expiryFromPolicy(
              input.publicationConsent?.checkedAt,
              TRUST_PASSPORT_EXPIRY_DAYS.publicationConsent,
            ),
          nowValue,
          REVIEWER.review,
          "consent_recorded",
          input.publicationConsent?.revokedAt,
          "consent_withdrawn",
          false,
          input.publicationConsent ? "consent_not_recorded" : "evidence_unavailable",
        ),
    input.video?.status === "rejected"
      ? {
          kind: "video_presence",
          status: "unavailable",
          checkedAt: iso(input.video.checkedAt),
          expiresAt: iso(input.video.expiresAt),
          reviewerRole: null,
          reasons: ["check_rejected"],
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
            input.video?.expiresAt ??
              expiryFromPolicy(input.video?.checkedAt, TRUST_PASSPORT_EXPIRY_DAYS.videoPresence),
            nowValue,
            REVIEWER.review,
            "video_reviewed",
          ),
    input.photoUniqueness?.status === "match" || input.photoUniqueness?.unique === false
      ? {
          kind: "photo_uniqueness",
          status: "revoked",
          checkedAt: iso(input.photoUniqueness.checkedAt),
          expiresAt: iso(input.photoUniqueness.expiresAt),
          reviewerRole: REVIEWER.photo,
          reasons: ["photo_match_found"],
        }
      : input.photoUniqueness?.status === "unavailable"
        ? {
            kind: "photo_uniqueness",
            status: "unavailable",
            checkedAt: iso(input.photoUniqueness.checkedAt),
            expiresAt: iso(input.photoUniqueness.expiresAt),
            reviewerRole: null,
            reasons: ["evidence_unavailable"],
          }
        : evidenceCheck(
            "photo_uniqueness",
            input.photoUniqueness?.checkedAt ?? null,
            input.photoUniqueness?.expiresAt,
            nowValue,
            REVIEWER.photo,
            "photo_uniqueness_checked",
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
    revision: crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          profileId: input.profileId,
          checks,
        }),
      )
      .digest("hex"),
    disclaimer: "review_signal_only",
  };
}

type PhotoSourceRow = {
  total: number;
  local: number;
  missing_hashes: number;
  checked_at: Date | string | null;
};

/** Read the current hash/match state without the catalogue's 10-minute cache. */
async function photoUniquenessEvidence(
  profileId: string,
): Promise<TrustPassportInput["photoUniqueness"]> {
  if (!dbAvailable()) return undefined;
  await ensurePhotoHashSchema();
  const [source] = await sql()<PhotoSourceRow[]>`
    SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE p.file_name NOT LIKE 'http%')::int AS local,
      COUNT(*) FILTER (
        WHERE p.file_name NOT LIKE 'http%' AND h.photo_id IS NULL
      )::int AS missing_hashes,
      max(h.created_at) AS checked_at
    FROM photos p
    LEFT JOIN photo_hashes h ON h.photo_id = p.id AND h.file_name = p.file_name
    WHERE p.profile_id = ${profileId}`;
  if (!source || source.total === 0) return undefined;
  const checkedAt = source.checked_at ? new Date(source.checked_at).toISOString() : null;
  if (source.local !== source.total || source.missing_hashes > 0) {
    return { status: "unavailable", checkedAt };
  }
  const matches = await findPhotoMatches(10_000);
  const hasMatch = matches.some(
    (match) => match.a.profileId === profileId || match.b.profileId === profileId,
  );
  return { status: hasMatch ? "match" : "unique", unique: !hasMatch, checkedAt };
}

type RelationshipRow = {
  status: TrustStatus;
  subject_role: TrustRole | null;
  reviewed_at: Date | string | null;
  valid_until: Date | string | null;
  representative_status: "pending" | "active" | "revoked" | null;
  consent_withdrawn_at: Date | string | null;
  revoked_at: Date | string | null;
  consent_expires_at: Date | string | null;
};

async function relationshipEvidence(
  profileId: string,
  fallback: PublicTrust | undefined,
  now: number,
): Promise<TrustPassportInput["relationship"]> {
  if (!dbAvailable()) return undefined;
  await ensureTrustSchema();
  const [row] = await sql()<RelationshipRow[]>`
    SELECT pt.status, pt.subject_role, pt.reviewed_at, pt.valid_until,
      pr.status AS representative_status, pr.consent_withdrawn_at,
      pr.revoked_at, pr.consent_expires_at
    FROM profile_trust pt
    LEFT JOIN profile_representatives pr ON pr.profile_id = pt.profile_id
    WHERE pt.profile_id = ${profileId}`;
  if (!row) {
    return fallback
      ? {
          status: fallback.status,
          role: fallback.role,
          reviewedAt: fallback.reviewedAt ?? null,
          validUntil: fallback.validUntil ?? null,
        }
      : undefined;
  }

  const consentRevoked = row.consent_withdrawn_at || row.revoked_at;
  const consentExpired =
    row.consent_expires_at && timestamp(row.consent_expires_at) !== null
      ? timestamp(row.consent_expires_at)! <= now
      : false;
  const relationshipExpired =
    row.valid_until && timestamp(row.valid_until) !== null
      ? timestamp(row.valid_until)! <= now
      : false;
  const consentActive =
    row.representative_status === "active" && !consentRevoked && !consentExpired;

  // Keep an expired review as `verified` evidence so the pure reducer can
  // expose `expired`; only a missing/withdrawn representation is downgraded.
  const status: TrustStatus = consentRevoked
    ? "verified"
    : !consentActive && !relationshipExpired && row.status === "verified"
      ? "pending"
      : row.status;
  return {
    status,
    role: row.subject_role,
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
    validUntil: row.valid_until ? new Date(row.valid_until).toISOString() : null,
    revokedAt: consentRevoked ? new Date(consentRevoked).toISOString() : null,
  };
}

let auditSchema: Promise<void> | null = null;

/** The audit contains access metadata only; it never stores evidence or documents. */
export function ensureTrustPassportAuditSchema(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  if (!auditSchema) {
    const s = sql();
    auditSchema = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS trust_passport_audit (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          profile_id TEXT NOT NULL,
          access_scope TEXT NOT NULL CHECK (access_scope IN ('profile','admin')),
          actor_tg_id BIGINT,
          passport_status TEXT NOT NULL,
          passport_revision TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`ALTER TABLE trust_passport_audit
        ADD COLUMN IF NOT EXISTS passport_revision TEXT NOT NULL DEFAULT ''`;
      await s`CREATE INDEX IF NOT EXISTS idx_trust_passport_audit_profile
        ON trust_passport_audit(profile_id, created_at DESC)`;
    })().catch((error) => {
      auditSchema = null;
      throw error;
    });
  }
  return auditSchema;
}

export async function auditTrustPassportRead(record: TrustPassportAuditRecord): Promise<void> {
  if (!dbAvailable()) return;
  await ensureTrustPassportAuditSchema();
  await sql().begin(async (tx) => {
    await tx`
      INSERT INTO trust_passport_audit ${tx({
        profile_id: record.profileId,
        access_scope: record.accessScope,
        actor_tg_id: record.actorTgUserId,
        passport_status: record.passportStatus,
        passport_revision: record.passportRevision,
      })}`;
    await tx`
      DELETE FROM trust_passport_audit
      WHERE created_at < now() - make_interval(days => ${TRUST_PASSPORT_AUDIT_RETENTION_DAYS}::int)`;
  });
}

async function publicProfileExists(profileId: string): Promise<boolean> {
  if (!dbAvailable()) return false;
  await ensureSchema();
  const [row] = await sql()<{ id: string }[]>`
    SELECT id FROM profiles
    WHERE id = ${profileId} AND status = 'published' AND NOT private
      AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND updated_at <= now()
    LIMIT 1`;
  return !!row;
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
    photoUniquenessEvidence(profileId).catch(() => undefined),
  ]);
  const currentTrust = trust.get(profileId);
  const currentCompliance = compliance.get(profileId);
  const videoExpiresAt = video?.reviewedAt
    ? new Date(new Date(video.reviewedAt).getTime() + VIDEO_FRESH_DAYS * 86_400_000).toISOString()
    : null;

  return buildTrustPassport({
    profileId,
    now,
    relationship: await relationshipEvidence(profileId, currentTrust, now.getTime()),
    adultStatus: currentCompliance
      ? {
          checkedAt: currentCompliance.ageCheckedAt,
          expiresAt: currentCompliance.ageExpiresAt,
          revokedAt: currentCompliance.ageRevokedAt,
        }
      : undefined,
    publicationConsent: currentCompliance
      ? {
          active: currentCompliance.consentAt
            ? true
            : currentCompliance.consentRevokedAt
              ? false
              : undefined,
          checkedAt: currentCompliance.consentAt,
          expiresAt: currentCompliance.consentExpiresAt,
          revokedAt: currentCompliance.consentRevokedAt,
        }
      : undefined,
    video: video
      ? {
          status: video.status,
          checkedAt: video.status === "approved" ? video.reviewedAt : null,
          expiresAt: videoExpiresAt,
        }
      : undefined,
    photoUniqueness: photos,
  });
}

/** Read path used by public profiles and the admin review surface. */
export async function readTrustPassport(
  profileId: string,
  accessScope: TrustPassportAccessScope,
  actorTgUserId: number | null = null,
  now = new Date(),
): Promise<TrustPassport> {
  const passport = await getTrustPassport(profileId, now);
  try {
    await auditTrustPassportRead({
      profileId,
      accessScope,
      actorTgUserId,
      passportStatus: passport.status,
      passportRevision: passport.revision,
    });
  } catch (error) {
    // A broken audit table must not turn a safe read into a profile outage.
    console.error("[trust-passport] audit write failed:", error);
  }
  return passport;
}

/** Public read path: drafts and closed/private profiles are intentionally opaque. */
export async function readPublicTrustPassport(
  profileId: string,
  now = new Date(),
): Promise<TrustPassport | null> {
  if (!(await publicProfileExists(profileId))) return null;
  return readTrustPassport(profileId, "profile", null, now);
}
