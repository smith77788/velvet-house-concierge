import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireOwner } from "@/server/telegram-auth";
import {
  listPersistedFeatureFlagAudit,
  listPersistedFeatureFlags,
  registerPersistedFeatureFlag,
  setPersistedFeatureFlagState,
  type FeatureFlagAudience,
  type FeatureFlagDefinition,
} from "@/server/feature-flags";

const initData = z.string().max(20_000);
const key = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/);
const reason = z.string().trim().min(3).max(300);

const ownerInput = z.object({ initData });
const audience = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }),
  z.object({ kind: z.literal("percentage"), percent: z.number().int().min(0).max(100) }),
]);

export const adminFeatureFlags = createServerFn({ method: "POST" })
  .validator((value: unknown) => ownerInput.parse(value))
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    const [flags, audit] = await Promise.all([
      listPersistedFeatureFlags(),
      listPersistedFeatureFlagAudit(),
    ]);
    return { flags, audit };
  });

export const adminSetFeatureFlagState = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    ownerInput
      .extend({
        key,
        reason,
        enabled: z.boolean().optional(),
        killSwitch: z.boolean().optional(),
      })
      .parse(value),
  )
  .handler(async ({ data }) => {
    const owner = requireOwner(data.initData);
    const flag = await setPersistedFeatureFlagState({
      key: data.key,
      actor: String(owner.id),
      reason: data.reason,
      enabled: data.enabled,
      killSwitch: data.killSwitch,
    });
    return { flag };
  });

export const adminRegisterFeatureFlag = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    ownerInput
      .extend({
        key,
        description: z.string().trim().min(3).max(300),
        owner: z.string().trim().min(2).max(120),
        metricName: z
          .string()
          .trim()
          .min(3)
          .max(120)
          .regex(/^[a-z][a-z0-9_.-]*$/),
        expiresAt: z.string().datetime({ offset: true }),
        audience,
        reason,
      })
      .parse(value),
  )
  .handler(async ({ data }) => {
    const owner = requireOwner(data.initData);
    const definition: FeatureFlagDefinition = {
      key: data.key,
      description: data.description,
      owner: data.owner,
      enabled: false,
      killSwitch: false,
      audience: data.audience as FeatureFlagAudience,
      metricName: data.metricName,
      expiresAt: data.expiresAt,
      updatedAt: new Date().toISOString(),
    };
    const flag = await registerPersistedFeatureFlag({
      definition,
      actor: String(owner.id),
      reason: data.reason,
    });
    return { flag };
  });
