export const TRUST_STATUSES = [
  "unverified",
  "pending",
  "verified",
  "rejected",
  "reverification",
] as const;

export type TrustStatus = (typeof TRUST_STATUSES)[number];

export const TRUST_STATES = [
  "individual_model",
  "verified_agency",
  "agency_manager",
  "pending_review",
  "suspended",
  "blocked",
] as const;

export type TrustState = (typeof TRUST_STATES)[number];
export type TrustRole = "owner" | "agency" | "manager";

export type TrustClaimEligibilityInput = {
  age: number;
  actorTgUserId: number;
  existingClaimantTgUserId: number | null;
};

/** Claim intake is adult-only and cannot replace another claimant. */
export function canRequestTrustClaim(input: TrustClaimEligibilityInput): boolean {
  return (
    Number.isInteger(input.age) &&
    input.age >= 18 &&
    (input.existingClaimantTgUserId === null ||
      input.existingClaimantTgUserId === input.actorTgUserId)
  );
}

const REVIEWED_STATES = new Set<TrustState>([
  "individual_model",
  "verified_agency",
  "agency_manager",
]);

export type TrustPublicationInput = {
  state: TrustState | null;
  role: TrustRole | null;
  actorTgUserId: number;
  claimedTgUserId: number;
  consentActive: boolean;
  validUntil: string | null;
  now?: number;
};

/** A reviewed profile may be published only for its consented claimant. */
export function canPublishTrustedProfile(input: TrustPublicationInput): boolean {
  if (input.actorTgUserId !== input.claimedTgUserId || !input.consentActive) return false;
  if (!input.state || !REVIEWED_STATES.has(input.state)) return false;
  if (input.validUntil && new Date(input.validUntil).getTime() <= (input.now ?? Date.now())) {
    return false;
  }
  return (
    (input.state === "individual_model" && input.role === "owner") ||
    (input.state === "verified_agency" && input.role === "agency") ||
    (input.state === "agency_manager" && input.role === "manager")
  );
}

/** Keep the public API's legacy vocabulary while storing richer server state. */
export function publicStatusForState(state: TrustState | null): TrustStatus {
  if (!state) return "unverified";
  if (state === "pending_review") return "pending";
  if (REVIEWED_STATES.has(state)) return "verified";
  return "rejected";
}

export function stateForReview(
  role: TrustRole,
  decision: "verified" | "rejected" | "reverification",
): TrustState {
  if (decision === "verified") {
    if (role === "owner") return "individual_model";
    if (role === "agency") return "verified_agency";
    return "agency_manager";
  }
  return decision === "reverification" ? "pending_review" : "blocked";
}

export function canTransitionTrustState(from: TrustState | null, to: TrustState): boolean {
  if (from === null) return to === "pending_review" || to === "suspended" || to === "blocked";
  if (from === "blocked") return to === "pending_review";
  if (from === "suspended") return to === "pending_review" || to === "blocked";
  if (from === "pending_review") return true;
  return to === "pending_review" || to === "suspended" || to === "blocked";
}

export function effectiveTrustState(input: {
  state: TrustState | null;
  consentActive: boolean;
  validUntil: string | null;
  now?: number;
}): TrustState | null {
  if (!input.state) return null;
  if (input.state === "blocked" || input.state === "suspended") return input.state;
  if (!input.consentActive) return "pending_review";
  if (
    input.state !== "pending_review" &&
    input.validUntil &&
    new Date(input.validUntil).getTime() <= (input.now ?? Date.now())
  ) {
    return "pending_review";
  }
  return input.state;
}

/** Only the explicit reviewed state may receive a public verified badge. */
export function canShowVerifiedTrust(status: TrustStatus): boolean {
  return status === "verified";
}

export function publicTrustLabel(
  status: TrustStatus,
  role: TrustRole | null,
  locale: "ru" | "en" | "ar" = "ru",
): string {
  if (locale === "en") {
    if (status === "verified") {
      return role === "agency"
        ? "Agency representation reviewed"
        : role === "manager"
          ? "Agency manager relationship reviewed"
          : "Profile relationship reviewed";
    }
    if (status === "pending") return "Review pending";
    if (status === "reverification") return "Review needed";
    if (status === "rejected") return "Not verified";
    return "Not reviewed";
  }
  if (locale === "ar") {
    if (status === "verified") {
      return role === "agency"
        ? "تمت مراجعة تمثيل الوكالة"
        : role === "manager"
          ? "تمت مراجعة صلة مدير الوكالة"
          : "تمت مراجعة صلة الملف";
    }
    if (status === "pending") return "المراجعة قيد الانتظار";
    if (status === "reverification") return "المراجعة مطلوبة";
    if (status === "rejected") return "غير موثّق";
    return "لم تتم المراجعة";
  }
  if (status === "verified") {
    return role === "agency"
      ? "Связь с агентством проверена"
      : role === "manager"
        ? "Связь с менеджером агентства проверена"
        : "Связь с профилем проверена";
  }
  if (status === "pending") return "Заявка на проверке";
  if (status === "reverification") return "Нужна повторная проверка";
  if (status === "rejected") return "Профиль не проверен";
  return "Профиль не проверен";
}
