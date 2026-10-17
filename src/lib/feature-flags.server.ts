import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireOwner } from "@/server/telegram-auth";
import {
  listPersistedFeatureFlagAudit,
  listPersistedFeatureFlags,
  setPersistedFeatureFlagState,
} from "@/server/feature-flags";

const initData = z.string().max(20_000);
const key = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/);
const reason = z.string().trim().min(3).max(300);

const ownerInput = z.object({ initData });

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
