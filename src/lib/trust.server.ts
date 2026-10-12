import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { dbAvailable } from "@/server/db";
import { verifyInitData, type TgUser, requirePerm } from "@/server/telegram-auth";
import { readSession, SESSION_COOKIE } from "@/server/client-session";
import {
  listMyTrustClaims,
  listMyTrustProfiles,
  listTrustReports,
  listTrustQueue,
  reportTrust,
  requestTrustClaim,
  resolveTrustReport,
  revokeTrustConsent,
  reviewTrustClaim,
  type TrustDecisionCode,
} from "@/server/trust";

const auth = z.object({ initData: z.string().max(16_384).default("") });
const profileId = z.string().uuid();
const role = z.enum(["owner", "agency", "manager"]);

// Same identity rule as "My profile" (me.server): signed initData in the Mini
// App, or the Telegram Login Widget session cookie on the website.
function currentUser(initData: string): TgUser | null {
  return (initData ? verifyInitData(initData) : null) ?? readSession(getCookie(SESSION_COOKIE));
}

export const trustRequest = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ profileId, role: role.optional() }).parse(d))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    if (!user) return { ok: false as const, reason: "unauthorized" as const };
    return await requestTrustClaim(user, data.profileId, data.role);
  });

/** The caller's claims plus their own placements that can still be claimed. */
export const trustMyClaims = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    if (!user || !dbAvailable()) return { ok: false as const, reason: "unauthorized" as const };
    const [claims, profiles] = await Promise.all([
      listMyTrustClaims(user.id),
      listMyTrustProfiles(user.id),
    ]);
    return { ok: true as const, claims, profiles };
  });

export const trustRevokeConsent = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ profileId }).parse(d))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    if (!user || !dbAvailable()) return { ok: false as const, reason: "unauthorized" as const };
    return { ok: await revokeTrustConsent(user.id, data.profileId) };
  });

export const adminTrustQueue = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation");
    return { items: await listTrustQueue() };
  });

const reviewDecision = z.enum(["verified", "rejected", "reverification"]);
const decisionCode = z.enum([
  "manual_review",
  "insufficient_consent",
  "profile_not_owned",
  "policy_concern",
  "reverification_requested",
  "identity_mismatch",
  "consent_withdrawn",
  "report_action",
  "appeal_review",
  "expired_review",
  "profile_changed",
]);

export const adminReviewTrust = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth.extend({ profileId, decision: reviewDecision, decisionCode }).parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation");
    return await reviewTrustClaim(
      admin.id,
      data.profileId,
      data.decision,
      data.decisionCode as TrustDecisionCode,
    );
  });

const reportReason = z.enum([
  "impersonation",
  "no_consent",
  "misrepresentation",
  "safety_concern",
  "other",
]);

export const trustReport = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ profileId, reason: reportReason }).parse(d))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    if (!user) return { ok: false as const, reason: "unauthorized" as const };
    return await reportTrust(user.id, data.profileId, data.reason);
  });

export const adminTrustReports = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "moderation");
    return { reports: await listTrustReports() };
  });

const moderation = z.enum(["dismiss", "suspend", "block"]);

export const adminResolveTrustReport = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth.extend({ reportId: z.string().uuid(), moderation, decisionCode }).parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "moderation");
    return await resolveTrustReport(
      admin.id,
      data.reportId,
      data.moderation,
      data.decisionCode as TrustDecisionCode,
    );
  });
