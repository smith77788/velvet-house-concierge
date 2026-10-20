import { dbAvailable, ensureSchema, sql } from "./db";
import { downloadRemotePhoto } from "./remote-photo";
import { deletePhotoFile, savePhotoDetailed } from "./uploads";

// Photos used to be addable as an external https link, stored as-is. For a
// closed-catalogue profile such a link is a permanent public URL that skips
// the signed /uploads route. This copies those photos into local storage
// (same SSRF-safe download and re-encode as new URL photos) and points the row
// at the stored file. A photo that cannot be fetched keeps its link and is
// retried on a later run, after the photos not tried yet.

type LinkedPhoto = { id: string; file_name: string };

export type PhotoUrlMigrationDeps = {
  download?: typeof downloadRemotePhoto;
  save?: typeof savePhotoDetailed;
  removeFile?: typeof deletePhotoFile;
};

export async function localizeClosedProfileLinkPhotos(
  deps: PhotoUrlMigrationDeps = {},
  limit = 200,
): Promise<{ copied: number; failed: number }> {
  if (!dbAvailable()) return { copied: 0, failed: 0 };
  const download = deps.download ?? downloadRemotePhoto;
  const save = deps.save ?? savePhotoDetailed;
  const removeFile = deps.removeFile ?? deletePhotoFile;
  const s = sql();
  await ensureSchema();
  const rows = await s<LinkedPhoto[]>`
    SELECT ph.id, ph.file_name FROM photos ph JOIN profiles p ON p.id = ph.profile_id
    WHERE p.private AND ph.file_name ~* '^https?://'
    ORDER BY ph.link_copy_failed_at NULLS FIRST, ph.created_at LIMIT ${limit}`;
  let copied = 0;
  let failed = 0;
  const markFailed = (id: string) =>
    s`UPDATE photos SET link_copy_failed_at = now() WHERE id = ${id}`.catch(() => undefined);
  for (const row of rows) {
    const fetched = await download(row.file_name);
    if (!fetched.ok) {
      failed++;
      await markFailed(row.id);
      console.warn(`[photos] could not copy linked photo ${row.id}: ${fetched.reason}`);
      continue;
    }
    const saved = await save(fetched.buffer);
    if (!saved.ok) {
      failed++;
      await markFailed(row.id);
      console.warn(`[photos] linked photo ${row.id} is not a usable image: ${saved.reason}`);
      continue;
    }
    // Only swap if the row still points at the same link (an admin may have
    // deleted or replaced it meanwhile).
    const updated = await s`
      UPDATE photos SET file_name = ${saved.name}
      WHERE id = ${row.id} AND file_name = ${row.file_name} RETURNING id`;
    if (updated.length) copied++;
    else await removeFile(saved.name);
  }
  if (copied || failed)
    console.log(`[photos] closed-catalogue link photos: ${copied} copied, ${failed} failed`);
  return { copied, failed };
}
