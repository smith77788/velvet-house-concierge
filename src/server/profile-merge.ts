import { dbAvailable, ensureSchema, sql, type DBProfile, type DBProfileLocation } from "./db";
import { duplicateReviewKey } from "./duplicate-intelligence";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MERGE_RETENTION_HOURS = 24;

export type MergeProfileInput = {
  survivorId: string;
  sourceId: string;
  actor: string;
  reason: string;
  idempotencyKey: string;
};

export type MergeProfileResult = {
  ok: true;
  mergeId: string;
  survivorId: string;
  sourceId: string;
  replayed: boolean;
  undoUntil: string;
};

type ProfileSnapshot = {
  status: DBProfile["status"];
  private: boolean;
  featured: boolean;
  topAt: string | null;
  topUntil: string | null;
  channelMessageId: number | null;
  languages: string[];
  interests: string[];
  shortIntro: string;
  bio: string;
  locations: DBProfileLocation[];
};

type MergeRow = {
  id: string;
  survivor_profile_id: string;
  source_profile_id: string;
  actor: string;
  reason: string;
  idempotency_key: string;
  survivor_snapshot: unknown;
  source_snapshot: unknown;
  merged_at: Date | string;
  undone_at: Date | string | null;
};

let schemaPromise: Promise<void> | null = null;

function iso(value: Date | string): string {
  return new Date(value).toISOString();
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function snapshot(profile: DBProfile): ProfileSnapshot {
  return {
    status: profile.status,
    private: Boolean(profile.private),
    featured: Boolean(profile.featured),
    topAt: profile.top_at,
    topUntil: profile.top_until,
    channelMessageId: profile.channel_message_id,
    languages: [...(profile.languages ?? [])],
    interests: [...(profile.interests ?? [])],
    shortIntro: profile.short_intro,
    bio: profile.bio,
    locations: (profile.locations ?? []).map((location) => ({ ...location })),
  };
}

function parseSnapshot(value: unknown): ProfileSnapshot {
  if (!value || typeof value !== "object") throw new Error("PROFILE_MERGE_SNAPSHOT_INVALID");
  const row = value as Partial<ProfileSnapshot>;
  if (row.status !== "draft" && row.status !== "published")
    throw new Error("PROFILE_MERGE_SNAPSHOT_INVALID");
  if (!Array.isArray(row.locations)) throw new Error("PROFILE_MERGE_SNAPSHOT_INVALID");
  return {
    status: row.status,
    private: Boolean(row.private),
    featured: Boolean(row.featured),
    topAt: typeof row.topAt === "string" ? row.topAt : null,
    topUntil: typeof row.topUntil === "string" ? row.topUntil : null,
    channelMessageId: typeof row.channelMessageId === "number" ? row.channelMessageId : null,
    languages: Array.isArray(row.languages)
      ? row.languages.filter((v): v is string => typeof v === "string")
      : [],
    interests: Array.isArray(row.interests)
      ? row.interests.filter((v): v is string => typeof v === "string")
      : [],
    shortIntro: typeof row.shortIntro === "string" ? row.shortIntro : "",
    bio: typeof row.bio === "string" ? row.bio : "",
    locations: row.locations
      .filter((item): item is DBProfileLocation => !!item && typeof item === "object")
      .map((item) => ({
        profile_id: String(item.profile_id),
        city_slug: String(item.city_slug),
        is_primary: Boolean(item.is_primary),
        sort_order: Number(item.sort_order) || 0,
      })),
  };
}

export function planProfileMerge(
  survivor: DBProfile,
  source: DBProfile,
): {
  survivorLanguages: string[];
  survivorInterests: string[];
  survivorShortIntro: string;
  survivorBio: string;
  survivorLocations: Array<{ citySlug: string; primary: boolean; order: number }>;
} {
  const existing = survivor.locations ?? [];
  const seen = new Set(existing.map((location) => location.city_slug));
  const survivorLocations = existing.map((location) => ({
    citySlug: location.city_slug,
    primary: location.is_primary,
    order: location.sort_order,
  }));
  for (const location of source.locations ?? []) {
    if (seen.has(location.city_slug)) continue;
    seen.add(location.city_slug);
    survivorLocations.push({
      citySlug: location.city_slug,
      primary: false,
      order: survivorLocations.length,
    });
  }
  if (!survivorLocations.length && survivor.city_slug) {
    survivorLocations.push({ citySlug: survivor.city_slug, primary: true, order: 0 });
  }
  return {
    survivorLanguages: unique([...(survivor.languages ?? []), ...(source.languages ?? [])]),
    survivorInterests: unique([...(survivor.interests ?? []), ...(source.interests ?? [])]),
    survivorShortIntro: survivor.short_intro.trim() || source.short_intro,
    survivorBio: survivor.bio.trim() || source.bio,
    survivorLocations,
  };
}

export async function ensureProfileMergeSchema(): Promise<void> {
  if (!dbAvailable()) return;
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await ensureSchema();
      const database = sql();
      await database`
        CREATE TABLE IF NOT EXISTS profile_merge_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          survivor_profile_id UUID NOT NULL REFERENCES profiles(id),
          source_profile_id UUID NOT NULL REFERENCES profiles(id),
          actor TEXT NOT NULL,
          reason TEXT NOT NULL,
          idempotency_key TEXT NOT NULL UNIQUE,
          survivor_snapshot JSONB NOT NULL,
          source_snapshot JSONB NOT NULL,
          merged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          undone_at TIMESTAMPTZ,
          CHECK (survivor_profile_id <> source_profile_id)
        )
      `;
      await database`CREATE INDEX IF NOT EXISTS idx_profile_merge_source ON profile_merge_records(source_profile_id, merged_at DESC)`;
      await database`CREATE INDEX IF NOT EXISTS idx_profile_merge_survivor ON profile_merge_records(survivor_profile_id, merged_at DESC)`;
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}

function result(row: MergeRow, replayed: boolean): MergeProfileResult {
  const mergedAt = new Date(row.merged_at);
  return {
    ok: true,
    mergeId: row.id,
    survivorId: row.survivor_profile_id,
    sourceId: row.source_profile_id,
    replayed,
    undoUntil: new Date(mergedAt.getTime() + MERGE_RETENTION_HOURS * 3_600_000).toISOString(),
  };
}

export async function mergeProfiles(input: MergeProfileInput): Promise<MergeProfileResult> {
  if (
    !UUID.test(input.survivorId) ||
    !UUID.test(input.sourceId) ||
    input.survivorId === input.sourceId
  )
    throw new Error("PROFILE_MERGE_PAIR_INVALID");
  const actor = input.actor.trim().slice(0, 120);
  const reason = input.reason.trim().slice(0, 300);
  const idempotencyKey = input.idempotencyKey.trim().slice(0, 200);
  if (!actor || !reason || idempotencyKey.length < 8)
    throw new Error("PROFILE_MERGE_INPUT_INVALID");
  if (!dbAvailable()) throw new Error("DATABASE_UNAVAILABLE");
  await ensureProfileMergeSchema();
  const database = sql();
  return database.begin(async (tx) => {
    const existing = await tx<MergeRow[]>`
      SELECT * FROM profile_merge_records WHERE idempotency_key = ${idempotencyKey} LIMIT 1`;
    if (existing[0]) return result(existing[0], true);
    await tx`SELECT id FROM profiles WHERE id IN (${input.survivorId}::uuid, ${input.sourceId}::uuid) ORDER BY id FOR UPDATE`;
    const rows = await tx<DBProfile[]>`
      SELECT * FROM profiles WHERE id IN (${input.survivorId}::uuid, ${input.sourceId}::uuid)`;
    const survivor = rows.find((profile) => profile.id === input.survivorId);
    const source = rows.find((profile) => profile.id === input.sourceId);
    if (!survivor || !source) throw new Error("PROFILE_NOT_FOUND");
    const locations = await tx<DBProfileLocation[]>`
      SELECT profile_id::text, city_slug, is_primary, sort_order
      FROM profile_locations
      WHERE profile_id IN (${survivor.id}::uuid, ${source.id}::uuid)
      ORDER BY profile_id, is_primary DESC, sort_order ASC`;
    survivor.locations = locations.filter((location) => location.profile_id === survivor.id);
    source.locations = locations.filter((location) => location.profile_id === source.id);
    const activeSource = await tx<{ id: string }[]>`
      SELECT id FROM profile_merge_records
      WHERE source_profile_id = ${source.id}::uuid AND undone_at IS NULL LIMIT 1`;
    if (activeSource[0]) throw new Error("PROFILE_ALREADY_MERGED");
    const survivorSnapshot = snapshot(survivor);
    const sourceSnapshot = snapshot(source);
    const plan = planProfileMerge(survivor, source);
    await tx`
      UPDATE profiles SET
        languages = ${plan.survivorLanguages},
        interests = ${plan.survivorInterests},
        short_intro = ${plan.survivorShortIntro},
        bio = ${plan.survivorBio},
        updated_at = now()
      WHERE id = ${survivor.id}::uuid`;
    await tx`DELETE FROM profile_locations WHERE profile_id = ${survivor.id}::uuid`;
    for (const location of plan.survivorLocations) {
      await tx`INSERT INTO profile_locations ${tx({
        profile_id: survivor.id,
        city_slug: location.citySlug,
        is_primary: location.primary,
        sort_order: location.order,
      })}`;
    }
    await tx`
      UPDATE profiles SET status = 'draft', private = TRUE, featured = FALSE,
        top_at = NULL, top_until = NULL, channel_message_id = NULL, updated_at = now()
      WHERE id = ${source.id}::uuid`;
    const [inserted] = await tx<MergeRow[]>`
      INSERT INTO profile_merge_records ${tx({
        survivor_profile_id: survivor.id,
        source_profile_id: source.id,
        actor,
        reason,
        idempotency_key: idempotencyKey,
        survivor_snapshot: sql().json(survivorSnapshot as never),
        source_snapshot: sql().json(sourceSnapshot as never),
      })}
      RETURNING *`;
    if (!inserted) throw new Error("PROFILE_MERGE_NOT_PERSISTED");
    const reviewKey = duplicateReviewKey(source.id, survivor.id);
    const payload = sql().json({
      schemaVersion: 1,
      event: "duplicate_intelligence.review",
      reviewKey,
      candidateIds: [source.id, survivor.id],
      decision: "merge",
      autoMerged: false,
      execution: "executed",
      mergeId: inserted.id,
    } as never);
    await tx`INSERT INTO profile_audit_events ${tx({
      profile_id: survivor.id,
      event: "duplicate_intelligence.review",
      actor,
      idempotency_key: idempotencyKey,
      payload,
    })}`;
    await tx`INSERT INTO profile_audit_events ${tx({
      profile_id: survivor.id,
      event: "profile.merge",
      actor,
      idempotency_key: idempotencyKey,
      payload: sql().json({
        sourceId: source.id,
        survivorId: survivor.id,
        reason,
        mergeId: inserted.id,
      } as never),
    })}`;
    return result(inserted, false);
  });
}

export async function undoProfileMerge(input: {
  mergeId: string;
  actor: string;
  reason: string;
}): Promise<{ ok: true; mergeId: string }> {
  if (!UUID.test(input.mergeId)) throw new Error("PROFILE_MERGE_ID_INVALID");
  if (!dbAvailable()) throw new Error("DATABASE_UNAVAILABLE");
  await ensureProfileMergeSchema();
  const database = sql();
  return database.begin(async (tx) => {
    const [merge] = await tx<MergeRow[]>`
      SELECT * FROM profile_merge_records WHERE id = ${input.mergeId}::uuid FOR UPDATE`;
    if (!merge) throw new Error("PROFILE_MERGE_NOT_FOUND");
    if (merge.undone_at) throw new Error("PROFILE_MERGE_ALREADY_UNDONE");
    const mergedAt = new Date(merge.merged_at);
    if (Date.now() > mergedAt.getTime() + MERGE_RETENTION_HOURS * 3_600_000)
      throw new Error("PROFILE_MERGE_UNDO_EXPIRED");
    const profiles = await tx<DBProfile[]>`
      SELECT * FROM profiles
      WHERE id IN (${merge.survivor_profile_id}::uuid, ${merge.source_profile_id}::uuid)
      ORDER BY id FOR UPDATE`;
    const survivor = profiles.find((profile) => profile.id === merge.survivor_profile_id);
    const source = profiles.find((profile) => profile.id === merge.source_profile_id);
    if (!survivor || !source) throw new Error("PROFILE_NOT_FOUND");
    if (new Date(survivor.updated_at).getTime() > mergedAt.getTime())
      throw new Error("PROFILE_MERGE_CHANGED_AFTER_MERGE");
    const survivorSnapshot = parseSnapshot(merge.survivor_snapshot);
    const sourceSnapshot = parseSnapshot(merge.source_snapshot);
    await tx`UPDATE profiles SET languages = ${survivorSnapshot.languages}, interests = ${survivorSnapshot.interests}, short_intro = ${survivorSnapshot.shortIntro}, bio = ${survivorSnapshot.bio}, status = ${survivorSnapshot.status}, private = ${survivorSnapshot.private}, featured = ${survivorSnapshot.featured}, top_at = ${survivorSnapshot.topAt}, top_until = ${survivorSnapshot.topUntil}, channel_message_id = ${survivorSnapshot.channelMessageId}, updated_at = now() WHERE id = ${merge.survivor_profile_id}::uuid`;
    await tx`UPDATE profiles SET status = ${sourceSnapshot.status}, private = ${sourceSnapshot.private}, featured = ${sourceSnapshot.featured}, top_at = ${sourceSnapshot.topAt}, top_until = ${sourceSnapshot.topUntil}, channel_message_id = ${sourceSnapshot.channelMessageId}, updated_at = now() WHERE id = ${merge.source_profile_id}::uuid`;
    await tx`DELETE FROM profile_locations WHERE profile_id IN (${merge.survivor_profile_id}::uuid, ${merge.source_profile_id}::uuid)`;
    for (const location of [...survivorSnapshot.locations, ...sourceSnapshot.locations]) {
      await tx`INSERT INTO profile_locations ${tx({ ...location })} ON CONFLICT (profile_id, city_slug) DO NOTHING`;
    }
    await tx`UPDATE profile_merge_records SET undone_at = now() WHERE id = ${merge.id}::uuid`;
    await tx`INSERT INTO profile_audit_events ${tx({
      profile_id: merge.survivor_profile_id,
      event: "profile.merge_undone",
      actor: input.actor.trim().slice(0, 120) || "system",
      idempotency_key: `undo:${merge.id}`,
      payload: sql().json({
        mergeId: merge.id,
        sourceId: merge.source_profile_id,
        reason: input.reason.trim().slice(0, 300),
      } as never),
    })}`;
    return { ok: true as const, mergeId: merge.id };
  });
}
