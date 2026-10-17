import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { actorName } from "@/server/crm";
import { ensureProfileMergeSchema, mergeProfiles, undoProfileMerge } from "@/server/profile-merge";
import { dbAvailable, sql } from "@/server/db";
import { requirePerm } from "@/server/telegram-auth";

const auth = z.object({ initData: z.string().max(16_384).default("") });
const uuid = z.string().uuid();

export type AdminProfileMergeRecord = {
  id: string;
  survivorId: string;
  sourceId: string;
  actor: string;
  reason: string;
  mergedAt: string;
  undoneAt: string | null;
  undoUntil: string;
  undoable: boolean;
};

export const adminMergeProfiles = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    auth
      .extend({
        survivorId: uuid,
        sourceId: uuid,
        idempotencyKey: z.string().trim().min(8).max(200),
        reason: z.string().trim().min(3).max(300),
      })
      .parse(value),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation", "profiles");
    return mergeProfiles({
      survivorId: data.survivorId,
      sourceId: data.sourceId,
      actor: actorName(admin),
      reason: data.reason,
      idempotencyKey: data.idempotencyKey,
    });
  });

export const adminUndoProfileMerge = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    auth.extend({ mergeId: uuid, reason: z.string().trim().min(3).max(300) }).parse(value),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation", "profiles");
    return undoProfileMerge({
      mergeId: data.mergeId,
      actor: actorName(admin),
      reason: data.reason,
    });
  });

export const adminProfileMergeHistory = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    auth.extend({ limit: z.number().int().min(1).max(100).default(50) }).parse(value),
  )
  .handler(async ({ data }): Promise<{ merges: AdminProfileMergeRecord[] }> => {
    requirePerm(data.initData, "moderation", "profiles");
    if (!dbAvailable()) return { merges: [] };
    await ensureProfileMergeSchema();
    const rows = await sql()<
      Array<{
        id: string;
        survivor_profile_id: string;
        source_profile_id: string;
        actor: string;
        reason: string;
        merged_at: string;
        undone_at: string | null;
      }>
    >`
      SELECT id::text, survivor_profile_id::text, source_profile_id::text,
        actor, reason, merged_at::text, undone_at::text
      FROM profile_merge_records
      ORDER BY merged_at DESC
      LIMIT ${data.limit}`;
    return {
      merges: rows.map((row) => {
        const mergedAt = new Date(row.merged_at);
        const undoUntil = new Date(mergedAt.getTime() + 24 * 3_600_000).toISOString();
        return {
          id: row.id,
          survivorId: row.survivor_profile_id,
          sourceId: row.source_profile_id,
          actor: row.actor,
          reason: row.reason,
          mergedAt: mergedAt.toISOString(),
          undoneAt: row.undone_at ? new Date(row.undone_at).toISOString() : null,
          undoUntil,
          undoable: !row.undone_at && Date.now() < Date.parse(undoUntil),
        };
      }),
    };
  });
