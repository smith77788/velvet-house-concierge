import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { actorName } from "@/server/crm";
import { getProfileById, listPhotos, listProfiles, type DBProfile } from "@/server/db";
import { requirePerm } from "@/server/telegram-auth";
import { dbAvailable, ensureSchema, sql } from "@/server/db";
import {
  assessDuplicate,
  createProfileAuditDuplicateReviewStore,
  recordDuplicateDecision,
  reviewableDuplicatePairs,
  type DuplicateDecision,
  type DuplicateRecord,
} from "@/server/duplicate-intelligence";
import { ensurePhotoHashSchema } from "@/server/photo-hash";
import { getContacts } from "@/server/model-chat";
import { ensureTrustSchema } from "@/server/trust";
import { getTrustPassport } from "@/server/trust-passport";
import { photoTrustFor } from "@/server/photo-trust-status";
import { calculateProfileQuality, type ProfileQualityInput } from "@/server/profile-checks";

const auth = z.object({ initData: z.string().max(16_384).default("") });
const profileId = z.string().uuid();
const decision = z.enum(["merge", "keep", "reject"]);

export type AdminDuplicateCandidate = {
  reviewKey: string;
  score: number;
  reviewThreshold: number;
  contentFingerprintMatch: boolean;
  contactsMatch: boolean;
  confirmedIdentityLinksMatch: boolean;
  photo: {
    leftIndex: number;
    rightIndex: number;
    distance: number;
    bits: number;
    similarity: number;
  } | null;
  reasons: string[];
  left: AdminDuplicateProfile;
  right: AdminDuplicateProfile;
  fieldDiffs: ReturnType<typeof assessDuplicate>["fieldDiffs"];
};

export type AdminDuplicateDecisionRecord = {
  reviewKey: string;
  candidateIds: string[];
  decision: DuplicateDecision;
  actor: string;
  idempotencyKey: string;
  createdAt: string;
  score: number | null;
  execution: "not_executed";
  autoMerged: false;
};

type AdminDuplicateProfile = {
  id: string;
  name: string;
  age: number;
  city: string;
  cities: string[];
  status: DBProfile["status"];
  private: boolean;
};

type PhotoHashRow = { profile_id: string; hash: string };
type IdentityLinkRow = { profile_id: string; tg_user_id: string };

function asDuplicateRecord(
  profile: DBProfile,
  photoFingerprints: string[],
  contacts: readonly string[] = [],
  confirmedIdentityLinks: readonly string[] = [],
): DuplicateRecord {
  return {
    id: profile.id,
    name: profile.name,
    age: profile.age,
    city: [profile.city_slug, ...(profile.locations ?? []).map((location) => location.city_slug)],
    languages: profile.languages,
    interests: profile.interests,
    shortIntro: profile.short_intro,
    bio: profile.bio,
    contacts,
    confirmedIdentityLinks,
    photoFingerprints,
  };
}

function publicProfile(profile: DBProfile): AdminDuplicateProfile {
  return {
    id: profile.id,
    name: profile.name,
    age: profile.age,
    city: profile.city_slug,
    cities: [
      profile.city_slug,
      ...(profile.locations ?? [])
        .map((location) => location.city_slug)
        .filter((city) => city !== profile.city_slug),
    ],
    status: profile.status,
    private: profile.private,
  };
}

async function photoHashesByProfile(profileIds: readonly string[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (!profileIds.length || !dbAvailable()) return result;
  await ensurePhotoHashSchema();
  const rows = await sql()<PhotoHashRow[]>`
    SELECT profile_id, hash
    FROM photo_hashes
    WHERE profile_id IN ${sql()(profileIds)}
    ORDER BY profile_id, hash`;
  for (const row of rows)
    result.set(row.profile_id, [...(result.get(row.profile_id) ?? []), row.hash]);
  return result;
}

async function recordsForProfiles(profiles: readonly DBProfile[]): Promise<DuplicateRecord[]> {
  const hashes = await photoHashesByProfile(profiles.map((profile) => profile.id));
  const identityLinks = await confirmedIdentityLinksByProfile(
    profiles.map((profile) => profile.id),
  );
  const contacts = await Promise.all(
    profiles.map(async (profile) => {
      const stored = await getContacts(profile.id);
      return [stored?.telegram, stored?.phone, stored?.whatsapp, stored?.other].filter(
        (value): value is string => Boolean(value?.trim()),
      );
    }),
  );
  return profiles.map((profile, index) =>
    asDuplicateRecord(
      profile,
      hashes.get(profile.id) ?? [],
      contacts[index],
      identityLinks.get(profile.id) ?? [],
    ),
  );
}

/**
 * A representative is identity evidence only after both sides of the trust
 * link are active/verified. The Telegram id is kept inside this server-only
 * comparison and is never returned in a candidate or audit payload.
 */
async function confirmedIdentityLinksByProfile(
  profileIds: readonly string[],
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (!profileIds.length || !dbAvailable()) return result;
  await ensureTrustSchema();
  const rows = await sql()<IdentityLinkRow[]>`
    SELECT pr.profile_id, pr.tg_user_id::text
    FROM profile_representatives pr
    JOIN profile_trust pt ON pt.profile_id = pr.profile_id
    WHERE pr.profile_id IN ${sql()(profileIds)}
      AND pr.status = 'active'
      AND pt.status = 'verified'
      AND pr.consent_withdrawn_at IS NULL
      AND pr.revoked_at IS NULL
    ORDER BY pr.profile_id, pr.tg_user_id`;
  for (const row of rows) {
    result.set(row.profile_id, [...(result.get(row.profile_id) ?? []), `tg:${row.tg_user_id}`]);
  }
  return result;
}

async function reviewedDuplicateKeys(): Promise<Set<string>> {
  if (!dbAvailable()) return new Set();
  await ensureSchema();
  const rows = await sql()<Array<{ review_key: string }>>`
    SELECT DISTINCT ON (payload->>'reviewKey') payload->>'reviewKey' AS review_key
    FROM profile_audit_events
    WHERE event = 'duplicate_intelligence.review'
      AND payload->>'reviewKey' IS NOT NULL
    ORDER BY payload->>'reviewKey', id DESC`;
  return new Set(rows.map((row) => row.review_key));
}

function toCandidate(
  assessment: ReturnType<typeof assessDuplicate>,
  profiles: ReadonlyMap<string, DBProfile>,
): AdminDuplicateCandidate | null {
  const left = profiles.get(assessment.leftId);
  const right = profiles.get(assessment.rightId);
  if (!left || !right) return null;
  return {
    reviewKey: assessment.reviewKey,
    score: assessment.score,
    reviewThreshold: assessment.reviewThreshold,
    contentFingerprintMatch: assessment.contentFingerprintMatch,
    contactsMatch: assessment.contactsMatch,
    confirmedIdentityLinksMatch: assessment.confirmedIdentityLinksMatch,
    photo: assessment.photo,
    reasons: assessment.reasons,
    left: publicProfile(left),
    right: publicProfile(right),
    fieldDiffs: assessment.fieldDiffs,
  };
}

export const adminDuplicateCandidates = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }): Promise<{ candidates: AdminDuplicateCandidate[] }> => {
    requirePerm(data.initData, "moderation", "profiles");
    const profiles = await listProfiles();
    const records = await recordsForProfiles(profiles);
    const reviewed = await reviewedDuplicateKeys();
    const byId = new Map(profiles.map((profile) => [profile.id, profile]));
    const candidates = reviewableDuplicatePairs(records, 100)
      .filter((assessment) => !reviewed.has(assessment.reviewKey))
      .map((assessment) => toCandidate(assessment, byId))
      .filter((candidate): candidate is AdminDuplicateCandidate => candidate !== null);
    return { candidates };
  });

export const adminRecordDuplicateDecision = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        leftId: profileId,
        rightId: profileId,
        decision,
        idempotencyKey: z.string().trim().min(8).max(200),
        confirmedByHuman: z.literal(true),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation", "profiles");
    if (data.leftId === data.rightId) throw new Error("DUPLICATE_PAIR_INVALID");
    const [left, right] = await Promise.all([
      getProfileById(data.leftId),
      getProfileById(data.rightId),
    ]);
    if (!left || !right) throw new Error("DUPLICATE_PROFILE_NOT_FOUND");
    const [leftRecord, rightRecord] = await recordsForProfiles([left, right]);
    return await recordDuplicateDecision(
      {
        left: leftRecord,
        right: rightRecord,
        decision: data.decision as DuplicateDecision,
        actor: actorName(admin),
        idempotencyKey: data.idempotencyKey,
        confirmedByHuman: data.confirmedByHuman,
      },
      createProfileAuditDuplicateReviewStore(),
    );
  });

/**
 * Read-only operator history for the duplicate queue. Decisions are kept
 * visible after the candidate leaves the active queue so an operator can
 * verify what happened without treating a merge intent as a data mutation.
 */
export const adminDuplicateDecisionHistory = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }): Promise<{ decisions: AdminDuplicateDecisionRecord[] }> => {
    requirePerm(data.initData, "moderation", "profiles");
    if (!dbAvailable()) return { decisions: [] };
    await ensureSchema();
    const rows = await sql()<
      Array<{
        review_key: string | null;
        candidate_ids: unknown;
        decision: string | null;
        actor: string;
        idempotency_key: string;
        created_at: string;
        score: string | number | null;
        execution: string | null;
        auto_merged: string | boolean | null;
      }>
    >`
      SELECT
        payload->>'reviewKey' AS review_key,
        payload->'candidateIds' AS candidate_ids,
        payload->>'decision' AS decision,
        actor,
        idempotency_key,
        created_at::text AS created_at,
        payload->>'score' AS score,
        payload->>'execution' AS execution,
        payload->>'autoMerged' AS auto_merged
      FROM profile_audit_events
      WHERE event = ${"duplicate_intelligence.review"}
      ORDER BY id DESC
      LIMIT 100`;

    const decisions = rows.flatMap((row) => {
      let rawIds = row.candidate_ids;
      if (typeof rawIds === "string") {
        try {
          rawIds = JSON.parse(rawIds) as unknown;
        } catch {
          rawIds = [];
        }
      }
      const ids = Array.isArray(rawIds)
        ? rawIds.filter((value): value is string => typeof value === "string")
        : [];
      const parsedDecision = decision.safeParse(row.decision);
      const execution = row.execution ?? "not_executed";
      const autoMerged = row.auto_merged === true || row.auto_merged === "true";
      if (
        !row.review_key ||
        !parsedDecision.success ||
        ids.length !== 2 ||
        execution !== "not_executed" ||
        autoMerged
      ) {
        return [];
      }
      const numericScore = row.score == null ? null : Number(row.score);
      return [
        {
          reviewKey: row.review_key,
          candidateIds: ids,
          decision: parsedDecision.data,
          actor: row.actor,
          idempotencyKey: row.idempotency_key,
          createdAt: row.created_at,
          score: Number.isFinite(numericScore) ? numericScore : null,
          execution: "not_executed" as const,
          autoMerged: false as const,
        },
      ];
    });
    return { decisions };
  });

export type AdminProfileQuality = ReturnType<typeof calculateProfileQuality> & {
  profileId: string;
  profileName: string;
};

function qualityInputFor(
  profile: DBProfile,
  photoCount: number,
  photoDuplicateCount: number,
  passport: Awaited<ReturnType<typeof getTrustPassport>>,
  conflictCount: number,
  now: Date,
): ProfileQualityInput {
  const video = passport.checks.find((check) => check.kind === "video_presence");
  const relationship = passport.checks.find((check) => check.kind === "profile_relationship");
  const verificationExpiry =
    passport.checks
      .map((check) => check.expiresAt)
      .filter((value): value is string => Boolean(value))
      .sort()[0] ?? null;
  const photo = passport.checks.find((check) => check.kind === "photo_uniqueness");
  return {
    photoCount,
    hasCover: photoCount > 0,
    name: profile.name,
    shortIntro: profile.short_intro,
    bio: profile.bio,
    details: profile.details,
    cities: [profile.city_slug, ...(profile.locations ?? []).map((location) => location.city_slug)],
    languages: profile.languages,
    availability: profile.availability,
    updatedAt: profile.updated_at,
    now,
    trustStatus: passport.status,
    trustValidUntil: relationship?.expiresAt ?? null,
    verificationExpiresAt: verificationExpiry,
    videoStatus: video?.status ?? "unavailable",
    videoCheckedAt: video?.checkedAt ?? null,
    videoExpiresAt: video?.expiresAt ?? null,
    photoCheckedAt: photo?.checkedAt ?? null,
    conflictCount,
    photoDuplicateCount,
  };
}

/** Admin-only projection. The public profile contracts never include this score. */
export const adminProfileQuality = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ profileId }).parse(d))
  .handler(async ({ data }): Promise<AdminProfileQuality> => {
    requirePerm(data.initData, "moderation", "profiles");
    const profile = await getProfileById(data.profileId);
    if (!profile) throw new Error("PROFILE_NOT_FOUND");
    const now = new Date();
    if (dbAvailable()) await ensureTrustSchema();
    const [photos, passport, photoTrust, conflicts] = await Promise.all([
      listPhotos(profile.id),
      getTrustPassport(profile.id, now),
      photoTrustFor([profile.id]),
      dbAvailable()
        ? (async () => {
            await ensureSchema();
            const [row] = await sql()<Array<{ count: number }>>`
              SELECT COUNT(*)::int AS count
              FROM trust_reports
              WHERE profile_id = ${profile.id} AND status = 'open'`;
            return row?.count ?? 0;
          })()
        : Promise.resolve(0),
    ]);
    return {
      profileId: profile.id,
      profileName: profile.name,
      ...calculateProfileQuality(
        qualityInputFor(
          profile,
          photos.length,
          photoTrust.get(profile.id)?.matchCount ?? 0,
          passport,
          conflicts,
          now,
        ),
      ),
    };
  });
