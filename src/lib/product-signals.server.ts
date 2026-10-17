import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getCityLiquiditySignals, getProfileQualitySignals } from "@/server/product-signals";
import { requirePerm, resolveUser } from "@/server/telegram-auth";

const auth = z.object({ initData: z.string().max(16_384).default("") });

export const productProfileSignals = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    auth.extend({ profileIds: z.array(z.string().uuid()).max(20) }).parse(value),
  )
  .handler(async ({ data }) => {
    if (!resolveUser(data.initData))
      return { ok: false as const, reason: "UNAUTHORIZED" as const, signals: {} };
    return { ok: true as const, signals: await getProfileQualitySignals(data.profileIds) };
  });

export const adminCityLiquidity = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    auth
      .extend({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30) })
      .parse(value),
  )
  .handler(async ({ data }) => {
    requirePerm(data.initData, "stats");
    return { ok: true as const, cities: await getCityLiquiditySignals(data.days) };
  });

export { getCityLiquiditySignals, getProfileQualitySignals };
