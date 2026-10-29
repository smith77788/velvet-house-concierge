import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  consumeContinuityPass,
  findDuplicateRequests,
  issueContinuityPass,
} from "@/server/product-controls";
import { resolveUser } from "@/server/telegram-auth";

const auth = z.object({ initData: z.string().max(16_384).default("") });
const resourceId = z.string().guid();

export const productContinuityIssue = createServerFn({ method: "POST" })
  .validator((value: unknown) => auth.extend({ resourceId }).parse(value))
  .handler(async ({ data }) => {
    const user = resolveUser(data.initData);
    if (!user) return { ok: false as const, reason: "UNAUTHORIZED" as const };
    const pass = await issueContinuityPass(user.id, data.resourceId);
    return { ok: true as const, pass };
  });

export const productContinuityConsume = createServerFn({ method: "POST" })
  .validator((value: unknown) => auth.extend({ token: z.string().max(128) }).parse(value))
  .handler(async ({ data }) => {
    const user = resolveUser(data.initData);
    if (!user) return { ok: false as const, reason: "UNAUTHORIZED" as const };
    const pass = await consumeContinuityPass(user.id, data.token);
    return pass
      ? { ok: true as const, pass }
      : { ok: false as const, reason: "NOT_FOUND" as const };
  });

export const productDuplicateShield = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    auth
      .extend({
        profileId: resourceId.nullable().optional(),
        city: z.string().trim().max(120).nullable().optional(),
        date: z.string().trim().max(32).nullable().optional(),
        duration: z.string().trim().max(80).nullable().optional(),
        language: z.string().trim().max(80).nullable().optional(),
      })
      .parse(value),
  )
  .handler(async ({ data }) => {
    const user = resolveUser(data.initData);
    if (!user) return { ok: false as const, reason: "UNAUTHORIZED" as const, duplicates: [] };
    const duplicates = await findDuplicateRequests(user.id, {
      profileId: data.profileId ?? null,
      city: data.city ?? null,
      date: data.date ?? null,
      duration: data.duration ?? null,
      language: data.language ?? null,
    });
    return { ok: true as const, duplicates };
  });

export { consumeContinuityPass, findDuplicateRequests, issueContinuityPass };
