import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requirePerm } from "@/server/telegram-auth";
import { sourceReport, type SourceRow } from "@/server/sources";

/** Admin reports: where new people in the bot came from, for the dashboard period. */
export const adminSourceReport = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string().max(8192).default(""),
        days: z.number().int().min(1).max(366),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<SourceRow[]> => {
    requirePerm(data.initData, "stats");
    return sourceReport(data.days);
  });
