import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/server/telegram-auth";
import { launchChecklist, type LaunchItem } from "@/server/launch";

/** Admin: the launch checklist (see src/server/launch.ts). */
export const adminLaunchChecklist = createServerFn({ method: "POST" })
  .validator((d: unknown) => {
    const initData = (d as { initData?: unknown } | null)?.initData;
    if (typeof initData !== "string" || initData.length > 8192) throw new Error("bad input");
    return { initData };
  })
  .handler(async ({ data }): Promise<LaunchItem[]> => {
    requireAdmin(data.initData);
    return launchChecklist();
  });
