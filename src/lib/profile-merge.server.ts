import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { actorName } from "@/server/crm";
import { mergeProfiles, undoProfileMerge } from "@/server/profile-merge";
import { requirePerm } from "@/server/telegram-auth";

const auth = z.object({ initData: z.string().max(16_384).default("") });
const uuid = z.string().uuid();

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
