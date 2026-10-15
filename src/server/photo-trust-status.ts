import { dbAvailable, ensureSchema, sql } from "./db";
import { ensurePhotoHashSchema, findPhotoMatches } from "./photo-hash";

/**
 * Durable public read-model for photo trust.
 *
 * The expensive perceptual-hash comparison belongs to the background worker.
 * Public requests only read this snapshot and verify that its source revision
 * is still current. A changed photo therefore fails closed to `pending` until
 * the next worker pass instead of showing a stale "unique" badge.
 */
export type PhotoTrustStatus = "clear" | "match" | "pending" | "unavailable";

export type PhotoTrustRecord = {
  status: PhotoTrustStatus;
  checkedAt: string | null;
  matchCount: number;
};

export type PhotoTrustSource = {
  totalPhotos: number;
  localPhotos: number;
  missingHashes: number;
};

export function derivePhotoTrustStatus(
  source: PhotoTrustSource,
  matchCount: number,
): PhotoTrustStatus {
  if (source.totalPhotos === 0 || source.localPhotos !== source.totalPhotos) return "unavailable";
  if (source.missingHashes > 0) return "pending";
  if (matchCount > 0) return "match";
  return "clear";
}

let schemaReady: Promise<void> | null = null;

export function ensurePhotoTrustStatusSchema(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  if (!schemaReady) {
    const s = sql();
    schemaReady = (async () => {
      await ensureSchema();
      await ensurePhotoHashSchema();
      await s`
        CREATE TABLE IF NOT EXISTS photo_trust_status (
          profile_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
          status TEXT NOT NULL CHECK (status IN ('clear', 'match', 'pending', 'unavailable')),
          source_revision TEXT NOT NULL,
          checked_at TIMESTAMPTZ,
          match_count INT NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_photo_trust_status_status
        ON photo_trust_status(status, updated_at DESC)`;
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

type SourceRow = {
  profile_id: string;
  total_photos: number;
  local_photos: number;
  missing_hashes: number;
  source_revision: string;
};

async function currentSources(profileIds?: readonly string[]): Promise<SourceRow[]> {
  const s = sql();
  if (profileIds?.length) {
    return s<SourceRow[]>`
      SELECT p.profile_id,
        COUNT(*)::int AS total_photos,
        COUNT(*) FILTER (WHERE p.file_name NOT LIKE 'http%')::int AS local_photos,
        COUNT(*) FILTER (
          WHERE p.file_name NOT LIKE 'http%' AND h.photo_id IS NULL
        )::int AS missing_hashes,
        md5(COALESCE(string_agg(
          p.id::text || ':' || p.file_name || ':' || COALESCE(h.hash, ''),
          '|' ORDER BY p.id
        ), '')) AS source_revision
      FROM photos p
      LEFT JOIN photo_hashes h ON h.photo_id = p.id AND h.file_name = p.file_name
      WHERE p.profile_id IN ${s(profileIds)}
      GROUP BY p.profile_id`;
  }
  return s<SourceRow[]>`
    SELECT p.profile_id,
      COUNT(*)::int AS total_photos,
      COUNT(*) FILTER (WHERE p.file_name NOT LIKE 'http%')::int AS local_photos,
      COUNT(*) FILTER (
        WHERE p.file_name NOT LIKE 'http%' AND h.photo_id IS NULL
      )::int AS missing_hashes,
      md5(COALESCE(string_agg(
        p.id::text || ':' || p.file_name || ':' || COALESCE(h.hash, ''),
        '|' ORDER BY p.id
      ), '')) AS source_revision
    FROM photos p
    LEFT JOIN photo_hashes h ON h.photo_id = p.id AND h.file_name = p.file_name
    GROUP BY p.profile_id`;
}

/**
 * Recompute the background read-model. This is intentionally not called by a
 * catalogue request: `findPhotoMatches` is allowed to be expensive here.
 */
export async function rebuildPhotoTrustStatuses(profileIds?: readonly string[]): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensurePhotoTrustStatusSchema();
  const [sources, matches] = await Promise.all([
    currentSources(profileIds),
    // No artificial cap: a capped scan could incorrectly publish `clear`.
    findPhotoMatches(Number.MAX_SAFE_INTEGER),
  ]);
  const matchedByProfile = new Map<string, Set<string>>();
  for (const match of matches) {
    const key = match.key;
    for (const profileId of [match.a.profileId, match.b.profileId]) {
      const keys = matchedByProfile.get(profileId) ?? new Set<string>();
      keys.add(key);
      matchedByProfile.set(profileId, keys);
    }
  }

  const checkedAt = new Date().toISOString();
  const rows = sources.map((source) => {
    const matchCount = matchedByProfile.get(source.profile_id)?.size ?? 0;
    return {
      profile_id: source.profile_id,
      status: derivePhotoTrustStatus(
        {
          totalPhotos: source.total_photos,
          localPhotos: source.local_photos,
          missingHashes: source.missing_hashes,
        },
        matchCount,
      ),
      source_revision: source.source_revision,
      checked_at: checkedAt,
      match_count: matchCount,
    };
  });
  if (!rows.length) return 0;

  const s = sql();
  await s`
    INSERT INTO photo_trust_status ${s(rows)}
    ON CONFLICT (profile_id) DO UPDATE SET
      status = EXCLUDED.status,
      source_revision = EXCLUDED.source_revision,
      checked_at = EXCLUDED.checked_at,
      match_count = EXCLUDED.match_count,
      updated_at = now()`;
  if (!profileIds?.length) {
    await s`
      DELETE FROM photo_trust_status t
      WHERE NOT EXISTS (
        SELECT 1 FROM photos p WHERE p.profile_id = t.profile_id
      )`;
  }
  return rows.length;
}

/** Cheap worker-side dirty check; it never runs the pair comparison. */
export async function photoTrustNeedsRebuild(): Promise<boolean> {
  if (!dbAvailable()) return false;
  await ensurePhotoTrustStatusSchema();
  const [row] = await sql()<{ needs: boolean }[]>`
    WITH current_source AS (
      SELECT p.profile_id,
        md5(COALESCE(string_agg(
          p.id::text || ':' || p.file_name || ':' || COALESCE(h.hash, ''),
          '|' ORDER BY p.id
        ), '')) AS source_revision
      FROM photos p
      LEFT JOIN photo_hashes h ON h.photo_id = p.id AND h.file_name = p.file_name
      GROUP BY p.profile_id
    )
    SELECT EXISTS (
      SELECT 1
      FROM photo_trust_status t
      LEFT JOIN current_source c ON c.profile_id = t.profile_id
      WHERE t.status = 'pending'
        OR c.source_revision IS NULL
        OR c.source_revision <> t.source_revision
    ) AS needs`;
  return row?.needs === true;
}

type ReadRow = {
  profile_id: string;
  effective_status: PhotoTrustStatus;
  checked_at: Date | string | null;
  match_count: number;
};

/**
 * Read only current snapshots. If a photo row/hash changed after the last
 * sweep, the revision mismatch is returned as `pending` until rebuilt.
 */
export async function photoTrustFor(
  profileIds: readonly string[],
): Promise<Map<string, PhotoTrustRecord>> {
  const out = new Map<string, PhotoTrustRecord>();
  if (!profileIds.length || !dbAvailable()) return out;
  await ensurePhotoTrustStatusSchema();
  const s = sql();
  const rows = await s<ReadRow[]>`
    WITH current_source AS (
      SELECT p.profile_id,
        md5(COALESCE(string_agg(
          p.id::text || ':' || p.file_name || ':' || COALESCE(h.hash, ''),
          '|' ORDER BY p.id
        ), '')) AS source_revision
      FROM photos p
      LEFT JOIN photo_hashes h ON h.photo_id = p.id AND h.file_name = p.file_name
      WHERE p.profile_id IN ${s(profileIds)}
      GROUP BY p.profile_id
    )
    SELECT t.profile_id,
      CASE WHEN c.source_revision = t.source_revision THEN t.status ELSE 'pending' END
        AS effective_status,
      CASE WHEN c.source_revision = t.source_revision THEN t.checked_at ELSE NULL END
        AS checked_at,
      t.match_count
    FROM photo_trust_status t
    JOIN current_source c ON c.profile_id = t.profile_id
    WHERE t.profile_id IN ${s(profileIds)}`;
  for (const row of rows) {
    out.set(row.profile_id, {
      status: row.effective_status,
      checkedAt: row.checked_at ? new Date(row.checked_at).toISOString() : null,
      matchCount: row.match_count,
    });
  }
  return out;
}

/** Invalidate immediately after a manager changes a match decision. */
export async function invalidatePhotoTrustProfiles(profileIds: readonly string[]): Promise<void> {
  if (!profileIds.length || !dbAvailable()) return;
  await ensurePhotoTrustStatusSchema();
  await sql()`
    UPDATE photo_trust_status
    SET status = 'pending', checked_at = NULL, updated_at = now()
    WHERE profile_id IN ${sql()(profileIds)}`;
}
