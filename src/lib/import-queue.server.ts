import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { listImportJobs, type ImportJobStatus } from "@/server/import-queue";
import { requirePerm } from "@/server/telegram-auth";

const input = z.object({
  initData: z.string().max(16_384),
  status: z.enum(["preview", "draft", "published", "cancelled", "failed"]).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

/** Read-only import queue for operators. Mutations still happen through the bot preview. */
export const adminImportJobs = createServerFn({ method: "POST" })
  .validator((value: unknown) => input.parse(value))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "profiles");
    return listImportJobs({
      status: data.status as ImportJobStatus | undefined,
      limit: data.limit,
    });
  });
