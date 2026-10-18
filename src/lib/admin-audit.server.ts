import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requirePerm } from "@/server/telegram-auth";
import { listUnifiedAudit } from "@/server/admin-audit";

export const adminAudit = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData: z.string().max(20_000) }).parse(value))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "stats");
    return { events: await listUnifiedAudit() };
  });
