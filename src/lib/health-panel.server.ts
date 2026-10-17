import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  collectHealthPanel,
  type HealthCheck,
  type HealthPanelSnapshot,
} from "@/server/health-panel";
import { requirePerm } from "@/server/telegram-auth";

export type { HealthCheck, HealthPanelSnapshot };

const healthPanelInput = z.object({ initData: z.string().max(16_384) });

/** Read-only operational snapshot exposed through the server-function boundary. */
export const adminHealthPanel = createServerFn({ method: "POST" })
  .validator((value: unknown) => healthPanelInput.parse(value))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "stats");
    return collectHealthPanel();
  });
