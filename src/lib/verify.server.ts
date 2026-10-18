import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requestClientIp } from "@/server/client-ip";
import { fixedWindowLimiter } from "./rate-limit";
import { CHECK_MAX, checkOfficial, loadOfficialSources, type CheckResult } from "@/server/official";
import { allowDistributedRateLimit } from "@/server/distributed-rate-limit";

// Public "is this really us?" check (see src/server/official.ts). Limited per
// address so it cannot be used to sweep through card numbers or usernames.
const allowCheck = fixedWindowLimiter({ windowMs: 10 * 60 * 1000, max: 20, maxKeys: 10_000 });

export type VerifyResult = CheckResult | { status: "rate_limited" };

export const verifyOfficial = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ value: z.string().max(CHECK_MAX) }).parse(d))
  .handler(async ({ data }): Promise<VerifyResult> => {
    const key = `ip:${requestClientIp()}`;
    if (
      !allowCheck(key) ||
      !(await allowDistributedRateLimit("official-check", key, {
        windowMs: 10 * 60 * 1000,
        max: 20,
      }))
    ) {
      return { status: "rate_limited" };
    }
    return checkOfficial(data.value, await loadOfficialSources());
  });
