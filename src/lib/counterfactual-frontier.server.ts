import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  simulateCounterfactualFrontier,
  type BusyInterval,
  type FrontierProposal,
} from "@/server/counterfactual-frontier";
import { requirePerm } from "@/server/telegram-auth";

/** Read-only transport boundary. This endpoint cannot create or mutate a hold. */

const instant = z.string().datetime({ offset: true });
const resourceKey = z.string().trim().min(1).max(200);
const leg = z.object({ resourceKey, startAt: instant, endAt: instant });
const proposal = z.object({
  id: z.string().trim().min(1).max(120),
  legs: z.array(leg).min(1).max(4),
  requiredTransferBufferMinutes: z
    .number()
    .int()
    .min(0)
    .max(24 * 60),
  durationMinutes: z
    .number()
    .finite()
    .positive()
    .max(24 * 60),
  riskScore: z.number().finite().min(0).max(1_000_000),
  uncertainty: z.enum(["known", "stale", "unknown"]).optional(),
});
const frontierInput = z.object({
  initData: z.string().max(16_384),
  snapshotVersion: z.string().trim().min(1).max(200),
  snapshotAgeSeconds: z
    .number()
    .int()
    .min(0)
    .max(24 * 60 * 60),
  proposals: z.array(proposal).min(1).max(64),
  busy: z.array(leg).max(256),
  maxOptions: z.number().int().min(1).max(20).optional(),
});

export const counterfactualFrontierSimulate = createServerFn({ method: "POST" })
  .validator((value: unknown) => frontierInput.parse(value))
  .handler(({ data }) => {
    requirePerm(data.initData, "moderation");
    return simulateCounterfactualFrontier({
      snapshotVersion: data.snapshotVersion,
      snapshotAgeSeconds: data.snapshotAgeSeconds,
      proposals: data.proposals as FrontierProposal[],
      busy: data.busy as BusyInterval[],
      maxOptions: data.maxOptions,
    });
  });
