import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { dbAvailable } from "@/server/db";
import { isAdminUser, requireAdmin, verifyInitData } from "@/server/telegram-auth";
import {
  listMyTrustClaims,
  listTrustQueue,
  requestTrustClaim,
  revokeTrustConsent,
  reviewTrustClaim,
  type TrustDecisionCode,
} from "@/server/trust";

const auth = z.object({ initData: z.string().max(16_384).default("") });
const profileId = z.string().uuid();
const role = z.enum(["owner", "agency"]);

export const trustRequest = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ profileId, role }).parse(d))
  .handler(async ({ data }) => {
    const user = verifyInitData(data.initData);
    if (!user) return { ok: false as const, reason: "unauthorized" as const };
    return await requestTrustClaim(user, data.profileId, data.role);
  });

export const trustMyClaims = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    const user = verifyInitData(data.initData);
    if (!user || !dbAvailable()) return { ok: false as const, reason: "unauthorized" as const };
    return { ok: true as const, claims: await listMyTrustClaims(user.id) };
  });

export const trustRevokeConsent = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ profileId }).parse(d))
  .handler(async ({ data }) => {
    const user = verifyInitData(data.initData);
    if (!user || !dbAvailable()) return { ok: false as const, reason: "unauthorized" as const };
    return { ok: await revokeTrustConsent(user.id, data.profileId) };
  });

export const adminTrustQueue = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    requireAdmin(data.initData);
    return { items: await listTrustQueue() };
  });

const reviewDecision = z.enum(["verified", "rejected", "reverification"]);
const decisionCode = z.enum([
  "manual_review",
  "insufficient_consent",
  "profile_not_owned",
  "policy_concern",
  "reverification_requested",
]);

export const adminReviewTrust = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth.extend({ profileId, decision: reviewDecision, decisionCode }).parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requireAdmin(data.initData);
    return await reviewTrustClaim(
      admin.id,
      data.profileId,
      data.decision,
      data.decisionCode as TrustDecisionCode,
    );
  });

// Keep the helper used by UI guards in one place; it intentionally does not
// grant access and never treats a Telegram account as identity verification.
export function isVerifiedAdmin(initData: string): boolean {
  const user = verifyInitData(initData);
  return !!user && isAdminUser(user);
}
