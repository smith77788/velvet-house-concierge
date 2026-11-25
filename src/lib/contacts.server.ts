import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requirePerm } from "@/server/telegram-auth";
import { actorName } from "@/server/crm";
import {
  SMART_RULES,
  dismissDuplicate,
  duplicatePairs,
  rollbackVersion,
  versionsOf,
  type ClientVersion,
  type DuplicatePair,
} from "@/server/smart-contacts";

// Admin side of the contacts toolkit (src/server/smart-contacts.ts).

const auth = z.object({ initData: z.string().max(8192).default("") });

export const crmDuplicatePairs = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }): Promise<{ pairs: DuplicatePair[] }> => {
    requirePerm(data.initData, "leads");
    return { pairs: await duplicatePairs() };
  });

export const crmDismissDuplicate = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ a: z.string().uuid(), b: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    await dismissDuplicate(data.a, data.b, actorName(admin));
    return { ok: true as const };
  });

export const crmVersions = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }): Promise<{ versions: ClientVersion[] }> => {
    requirePerm(data.initData, "leads");
    return { versions: await versionsOf(data.id) };
  });

export const crmRollback = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth.extend({ id: z.string().uuid(), version: z.number().int().positive() }).parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    return { ok: await rollbackVersion(data.id, data.version, actorName(admin)) };
  });

export const crmSmartRules = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "leads");
    return { rules: SMART_RULES.map((r) => ({ ...r })) };
  });
