import path from "node:path";
import { dbAvailable, ensureSchema, sql } from "./db";
import { broadcast, onBroadcast } from "./cluster-ipc";
import { UPLOAD_DIR } from "./uploads";
import { escapeHtml, notifyAdmins } from "./inquiry";
import { withDistributedJobLock } from "./distributed-job-lock";

// Photo fingerprints: the same picture in two profiles is the surest sign of
// a fake (a stolen photo, or one model placed twice). Every stored photo gets
// a 64-bit difference hash (dHash): small edits — a crop, recompression, the
// neural upscale — keep it within a few bits, a different photo lands about
// 32 bits away. Managers see matches across different profiles and either fix
// them or mark the pair as fine (e.g. the same model listed in two cities).

/** Bits two photos may differ by and still count as the same picture. */
export const MATCH_DISTANCE = 6;

type Sharp = typeof import("sharp").default;
let sharpPromise: Promise<Sharp | null> | undefined;

/** Keep the native decoder out of server boot; photo scans fail closed if unavailable. */
function loadSharp(): Promise<Sharp | null> {
  sharpPromise ??= import("sharp")
    .then((module) => module.default)
    .catch((error) => {
      console.error("[photo-hash] sharp unavailable, fingerprinting skipped:", error);
      return null;
    });
  return sharpPromise;
}

/** dHash of a 9×8 grayscale image (row-major): 64 bits as 16 hex digits. */
export function dHashFromGray(px: ArrayLike<number>): string {
  if (px.length < 72) throw new Error("need 9x8 pixels");
  let hi = 0;
  let lo = 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const bit = px[y * 9 + x] < px[y * 9 + x + 1] ? 1 : 0;
      const i = y * 8 + x;
      if (i < 32) hi = ((hi << 1) | bit) >>> 0;
      else lo = ((lo << 1) | bit) >>> 0;
    }
  }
  return hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0");
}

export async function photoHash(input: Buffer | string): Promise<string> {
  const sharp = await loadSharp();
  if (!sharp) throw new Error("photo decoder unavailable");
  const px = await sharp(input, { failOn: "none" })
    .rotate()
    .grayscale()
    .resize(9, 8, { fit: "fill" })
    .raw()
    .toBuffer();
  return dHashFromGray(px);
}

function popcount32(n: number): number {
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Bits two hashes differ by (0…64). */
export function hamming(a: string, b: string): number {
  const ah = parseInt(a.slice(0, 8), 16);
  const al = parseInt(a.slice(8), 16);
  const bh = parseInt(b.slice(0, 8), 16);
  const bl = parseInt(b.slice(8), 16);
  return popcount32((ah ^ bh) >>> 0) + popcount32((al ^ bl) >>> 0);
}

/** Order-independent key of a pair of photos. */
export const pairKey = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);

let _schema: Promise<void> | null = null;

export function ensurePhotoHashSchema(): Promise<void> {
  if (!_schema) {
    const s = sql();
    _schema = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS photo_hashes (
          photo_id UUID PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
          profile_id UUID NOT NULL,
          file_name TEXT NOT NULL,
          hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_photo_hashes_profile ON photo_hashes(profile_id)`;
      // A pair a manager looked at: "ok" (fine as it is) stops showing it;
      // every pair is announced to the managers once.
      await s`
        CREATE TABLE IF NOT EXISTS photo_match_reviews (
          pair_key TEXT PRIMARY KEY,
          status TEXT NOT NULL DEFAULT 'notified',
          reviewed_by TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

/**
 * Fingerprint the stored photos that have none yet (or whose file changed,
 * e.g. replaced by its upscaled copy). Linked photos (http…) are skipped.
 */
export async function hashMissingPhotos(limit = 200): Promise<number> {
  await ensurePhotoHashSchema();
  const rows = await sql()<{ id: string; profile_id: string; file_name: string }[]>`
    SELECT p.id, p.profile_id, p.file_name FROM photos p
    LEFT JOIN photo_hashes h ON h.photo_id = p.id
    WHERE p.file_name NOT LIKE 'http%' AND (h.photo_id IS NULL OR h.file_name <> p.file_name)
    ORDER BY p.created_at DESC
    LIMIT ${limit}`;
  let done = 0;
  for (const r of rows) {
    let hash: string;
    try {
      hash = await photoHash(path.join(UPLOAD_DIR, r.file_name));
    } catch (e) {
      console.warn(`[photo-hash] ${r.file_name}: ${(e as Error).message}`);
      continue;
    }
    await sql()`
      INSERT INTO photo_hashes ${sql()({
        photo_id: r.id,
        profile_id: r.profile_id,
        file_name: r.file_name,
        hash,
      })}
      ON CONFLICT (photo_id) DO UPDATE SET
        profile_id = EXCLUDED.profile_id, file_name = EXCLUDED.file_name,
        hash = EXCLUDED.hash, created_at = now()`;
    done++;
  }
  return done;
}

type HashedPhoto = {
  photoId: string;
  profileId: string;
  profileName: string;
  fileName: string;
  hash: string;
};

export type PhotoMatch = { key: string; a: HashedPhoto; b: HashedPhoto; distance: number };

/**
 * Select the next matches that have not been announced yet.
 *
 * Keep the batch limit before writing review rows: marking more rows than we
 * actually send would permanently hide the remainder from the notification
 * queue. The helper is pure so the batching rule stays easy to verify.
 */
export function nextUnannouncedMatches(
  matches: PhotoMatch[],
  reviewedKeys: ReadonlySet<string>,
  limit = 10,
): PhotoMatch[] {
  if (limit <= 0) return [];
  return matches.filter((match) => !reviewedKeys.has(match.key)).slice(0, limit);
}

/** Pairs of near-identical photos in different profiles, closest first. */
export function matchPairs(photos: HashedPhoto[], max = MATCH_DISTANCE): PhotoMatch[] {
  // Two 16-digit hashes within `max` bits differ in at most `max` hex digits,
  // so cut into max + 1 segments they share one identical segment: compare
  // only photos in a common bucket instead of every pair (the scan runs over
  // the whole catalogue on the request path).
  const parts = max + 1;
  const buckets = new Map<string, number[]>();
  photos.forEach((photo, index) => {
    const hash = photo.hash.toLowerCase();
    if (!/^[0-9a-f]{16}$/.test(hash)) return;
    for (let part = 0; part < parts; part++) {
      const from = Math.floor((part * 16) / parts);
      const to = Math.floor(((part + 1) * 16) / parts);
      const key = `${part}:${hash.slice(from, to)}`;
      const list = buckets.get(key);
      if (list) list.push(index);
      else buckets.set(key, [index]);
    }
  });
  const seen = new Set<number>();
  const pairs: Array<[number, number]> = [];
  for (const members of buckets.values())
    for (let x = 0; x < members.length; x++)
      for (let y = x + 1; y < members.length; y++) {
        const id = members[x] * photos.length + members[y];
        if (seen.has(id)) continue;
        seen.add(id);
        pairs.push([members[x], members[y]]);
      }
  pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const out: PhotoMatch[] = [];
  for (const [i, j] of pairs) {
    const a = photos[i];
    const b = photos[j];
    if (a.profileId === b.profileId) continue;
    const distance = hamming(a.hash, b.hash);
    if (distance <= max) out.push({ key: pairKey(a.photoId, b.photoId), a, b, distance });
  }
  return out.sort((x, y) => x.distance - y.distance);
}

async function hashedPhotos(): Promise<HashedPhoto[]> {
  await ensurePhotoHashSchema();
  const rows = await sql()<
    { photo_id: string; profile_id: string; name: string; file_name: string; hash: string }[]
  >`
    SELECT h.photo_id, h.profile_id, pr.name, h.file_name, h.hash
    FROM photo_hashes h
    JOIN photos p ON p.id = h.photo_id AND p.file_name = h.file_name
    JOIN profiles pr ON pr.id = h.profile_id`;
  return rows.map((r) => ({
    photoId: r.photo_id,
    profileId: r.profile_id,
    profileName: r.name,
    fileName: r.file_name,
    hash: r.hash,
  }));
}

/** Matches managers haven't marked as fine. */
export async function findPhotoMatches(limit = 100): Promise<PhotoMatch[]> {
  if (!dbAvailable()) return [];
  const all = matchPairs(await hashedPhotos());
  if (!all.length) return [];
  const ok = new Set(
    (
      await sql()<{ pair_key: string }[]>`
        SELECT pair_key FROM photo_match_reviews
        WHERE status = 'ok' AND pair_key IN ${sql()(all.map((m) => m.key))}`
    ).map((r) => r.pair_key),
  );
  return all.filter((m) => !ok.has(m.key)).slice(0, limit);
}

/** A manager marks a pair as fine (same model, two listings) so it stops showing. */
export async function markPhotoMatchOk(key: string, by: string): Promise<void> {
  await ensurePhotoHashSchema();
  await sql()`
    INSERT INTO photo_match_reviews ${sql()({ pair_key: key, status: "ok", reviewed_by: by })}
    ON CONFLICT (pair_key) DO UPDATE SET status = 'ok', reviewed_by = EXCLUDED.reviewed_by,
      updated_at = now()`;
  resetUniqueCache();
  // The read-model module imports this file for the expensive scan. Keep the
  // dependency lazy here, after the write, and fail closed if a refresh is
  // temporarily unavailable; the next worker pass will rebuild it.
  const photoIds = key.split(":").filter(Boolean);
  if (photoIds.length === 2) {
    try {
      const rows = await sql()<{ profile_id: string }[]>`
        SELECT DISTINCT profile_id FROM photo_hashes
        WHERE photo_id IN ${sql()(photoIds)}`;
      if (rows.length) {
        const { invalidatePhotoTrustProfiles } = await import("./photo-trust-status");
        await invalidatePhotoTrustProfiles(rows.map((row) => row.profile_id));
      }
    } catch (error) {
      console.warn("[photo-hash] trust read-model invalidation deferred:", error);
    }
  }
}

// Public "photos checked for uniqueness": every stored photo of the profile is
// fingerprinted and none matches another profile. Cached briefly: the
// comparison runs over the whole catalogue.
let uniqueCache: { at: number; value: Promise<Map<string, boolean>> } | null = null;
const UNIQUE_TTL_MS = 10 * 60_000;

async function computeUnique(): Promise<Map<string, boolean>> {
  const photos = await hashedPhotos();
  const matched = new Set<string>();
  for (const m of await findPhotoMatches(10_000)) {
    matched.add(m.a.profileId);
    matched.add(m.b.profileId);
  }
  const pending = await sql()<{ profile_id: string }[]>`
    SELECT DISTINCT p.profile_id FROM photos p
    LEFT JOIN photo_hashes h ON h.photo_id = p.id AND h.file_name = p.file_name
    WHERE p.file_name NOT LIKE 'http%' AND h.photo_id IS NULL`;
  const unhashed = new Set(pending.map((r) => r.profile_id));
  const out = new Map<string, boolean>();
  for (const p of photos) {
    out.set(p.profileId, !matched.has(p.profileId) && !unhashed.has(p.profileId));
  }
  return out;
}

export async function uniquePhotoFlags(): Promise<Map<string, boolean>> {
  if (!dbAvailable()) return new Map();
  if (!uniqueCache || Date.now() - uniqueCache.at > UNIQUE_TTL_MS) {
    const value = computeUnique().catch((e) => {
      uniqueCache = null;
      throw e;
    });
    uniqueCache = { at: Date.now(), value };
  }
  return await uniqueCache.value;
}

/** Tests and the hasher: forget the cached flags after new fingerprints. */
export function resetUniqueCache(): void {
  uniqueCache = null;
  broadcast("photo-flags-changed");
}
onBroadcast("photo-flags-changed", () => {
  uniqueCache = null;
});

/** New matches since the last sweep, each announced to the managers once. */
export async function announceNewMatches(webAppUrl = ""): Promise<number> {
  const matches = await findPhotoMatches(500);
  if (!matches.length) return 0;
  const reviewed = await sql()<{ pair_key: string }[]>`
    SELECT pair_key FROM photo_match_reviews
    WHERE pair_key IN ${sql()(matches.map((m) => m.key))}`;
  const candidates = nextUnannouncedMatches(matches, new Set(reviewed.map((row) => row.pair_key)));
  if (!candidates.length) return 0;
  const fresh = await sql()<{ pair_key: string }[]>`
    INSERT INTO photo_match_reviews (pair_key)
    SELECT unnest(${candidates.map((m) => m.key)}::text[])
    ON CONFLICT (pair_key) DO NOTHING
    RETURNING pair_key`;
  const keys = new Set(fresh.map((r) => r.pair_key));
  const list = candidates.filter((m) => keys.has(m.key));
  if (!list.length) return 0;
  const lines = list.map(
    (m) =>
      `• «${escapeHtml(m.a.profileName)}» и «${escapeHtml(m.b.profileName)}» ` +
      `(${m.distance === 0 ? "одно и то же фото" : `отличие ${m.distance} из 64`})`,
  );
  await notifyAdmins(
    [
      "🧬 <b>Одинаковые фото в разных анкетах</b>",
      ...lines,
      "",
      "Проверьте, не чужие ли это фото. Если это одна модель в двух анкетах, отметьте пару " +
        "как нормальную: Админка → Доверие → Совпадения фото." +
        (webAppUrl ? `\n${webAppUrl}/admin?tab=trust` : ""),
    ].join("\n"),
  );
  return list.length;
}

let started = false;
let stopped = false;

/** Fingerprint new photos every few minutes and announce new matches. */
export function startPhotoHasher(webAppUrl = ""): void {
  if (started || !dbAvailable()) return;
  started = true;
  void (async () => {
    await new Promise((r) => setTimeout(r, 90_000));
    let readModelBootstrapped = false;
    while (!stopped) {
      try {
        await withDistributedJobLock("job:photo-hash", async () => {
          const n = await hashMissingPhotos();
          // Build once on an existing database, then only rebuild after new
          // fingerprints. Public reads stay cheap and fail closed between runs.
          const { photoTrustNeedsRebuild, rebuildPhotoTrustStatuses } =
            await import("./photo-trust-status");
          if (n || !readModelBootstrapped || (await photoTrustNeedsRebuild())) {
            await rebuildPhotoTrustStatuses();
            readModelBootstrapped = true;
          }
          if (n) {
            resetUniqueCache();
            await announceNewMatches(webAppUrl);
          }
        });
      } catch (e) {
        console.error("[photo-hash] sweep failed:", e);
      }
      await new Promise((r) => setTimeout(r, 5 * 60_000));
    }
  })();
}

export function stopPhotoHasher(): void {
  stopped = true;
}
