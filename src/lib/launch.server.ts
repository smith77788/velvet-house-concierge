import { createServerFn } from "@tanstack/react-start";
import { requireAdmin, requireOwner } from "@/server/telegram-auth";
import { launchChecklist, type LaunchItem } from "@/server/launch";
import { domainStatus, type DomainStatus } from "@/server/domain-status";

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

/** Admin: is the owner's own domain connected (see src/server/domain-status.ts). */
export const adminDomainStatus = createServerFn({ method: "POST" })
  .validator((d: unknown) => {
    const v = d as { initData?: unknown; force?: unknown } | null;
    if (typeof v?.initData !== "string" || v.initData.length > 8192) throw new Error("bad input");
    return { initData: v.initData, force: v.force === true };
  })
  .handler(async ({ data }): Promise<DomainStatus> => {
    requireOwner(data.initData);
    return domainStatus(data.force);
  });
