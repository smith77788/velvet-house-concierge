import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requirePerm } from "@/server/telegram-auth";
import { botEntryReport, type BotEntryReport } from "@/server/bot-entry-report";

/** Admin reports: how many who started the bot reached the app and a request. */
export const adminBotEntryReport = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string().max(8192).default(""),
        days: z.number().int().min(1).max(366),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<BotEntryReport> => {
    requirePerm(data.initData, "stats");
    return botEntryReport(data.days);
  });
