import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getTrustPassport } from "@/server/trust-passport";

const input = z.object({ profileId: z.string().uuid() });

/** Read-only server boundary for the document-free public Trust Passport. */
export const trustPassport = createServerFn({ method: "POST" })
  .validator((data: unknown) => input.parse(data))
  .handler(async ({ data }) => getTrustPassport(data.profileId));

export { getTrustPassport };
export type {
  TrustPassport,
  TrustPassportCheck,
  TrustPassportCheckKind,
  TrustPassportCheckStatus,
  TrustPassportReasonCode,
  TrustPassportReviewerRole,
  TrustPassportStatus,
} from "@/server/trust-passport";
