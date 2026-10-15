import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readPublicTrustPassport, readTrustPassport } from "@/server/trust-passport";
import { requirePerm } from "@/server/telegram-auth";

const input = z.object({ profileId: z.string().uuid() });

/** Read-only server boundary for the document-free public Trust Passport. */
export const trustPassport = createServerFn({ method: "POST" })
  .validator((data: unknown) => input.parse(data))
  .handler(async ({ data }) => readPublicTrustPassport(data.profileId));

const adminInput = input.extend({ initData: z.string().max(16_384).default("") });

export const adminTrustPassport = createServerFn({ method: "POST" })
  .validator((data: unknown) => adminInput.parse(data))
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation");
    return readTrustPassport(data.profileId, "admin", admin.id);
  });

export { readPublicTrustPassport, readTrustPassport };
export type {
  TrustPassport,
  TrustPassportCheck,
  TrustPassportCheckKind,
  TrustPassportCheckStatus,
  TrustPassportReasonCode,
  TrustPassportReviewerRole,
  TrustPassportStatus,
  TrustPassportAccessScope,
  TrustPassportAuditRecord,
} from "@/server/trust-passport";
