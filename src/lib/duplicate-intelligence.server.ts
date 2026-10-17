import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { actorName } from "@/server/crm";
import { getProfileById, listProfiles, type DBProfile } from "@/server/db";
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

const auth = z.object({ initData: z.string().max(16_384).default("") });
const profileId = z.string().uuid();
const decision = z.enum(["merge", "keep", "reject"]);

export type AdminDuplicateCandidate = {
  reviewKey: string;
  score: number;
  reviewThreshold: number;
  contentFingerprintMatch: boolean;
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

function asDuplicateRecord(profile: DBProfile, photoFingerprints: string[]): DuplicateRecord {
  return {
    id: profile.id,
    name: profile.name,
    age: profile.age,
    city: [profile.city_slug, ...(profile.locations ?? []).map((location) => location.city_slug)],
    languages: profile.languages,
    interests: profile.interests,
    shortIntro: profile.short_intro,
    bio: profile.bio,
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
  return profiles.map((profile) => asDuplicateRecord(profile, hashes.get(profile.id) ?? []));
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
