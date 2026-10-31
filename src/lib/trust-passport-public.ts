import type { TrustPassport as Passport } from "@/server/trust-passport";

/** Whether the passport has anything to show: a status beyond «not reviewed» or a confirmed check. */
export function hasPublicEvidence(passport: Passport): boolean {
  return (
    passport.status !== "unverified" ||
    passport.checks.some((check) => check.status === "confirmed")
  );
}
