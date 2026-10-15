import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requirePerm } from "@/server/telegram-auth";
import { getInsights } from "@/server/insights";
import { buildControlTowerRecommendations } from "@/server/control-tower-recommendations";

const input = z.object({
  initData: z.string().max(16_384),
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
});

export const adminControlTowerRecommendations = createServerFn({ method: "POST" })
  .validator((value: unknown) => input.parse(value))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "stats");
    return buildControlTowerRecommendations(await getInsights(data.days));
  });
