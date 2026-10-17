import type { TrustStatus } from "./trust-policy";

export type ProfileQualityInput = {
  trustStatus: TrustStatus;
  ageConfirmed: boolean;
  consentConfirmed: boolean;
  photosUnique: boolean | null;
  videoFresh: boolean;
  updatedAt: string | null;
  responseMinutes: number | null;
  availability: "available" | "limited" | "unavailable";
};

export type ProfileQualitySignal = {
  score: number;
  band: "strong" | "standard" | "needs_review";
  routingBoost: number;
  reasons: readonly QualityReason[];
};

type QualityReason =
  "trust" | "age" | "consent" | "photos" | "video" | "freshness" | "response" | "availability";

const DAY = 86_400_000;

function freshness(updatedAt: string | null, now: number): number {
  if (!updatedAt) return 0;
  const at = new Date(updatedAt).getTime();
  if (!Number.isFinite(at)) return 0;
  const age = Math.max(0, now - at);
  return age <= 7 * DAY ? 8 : age <= 30 * DAY ? 5 : age <= 90 * DAY ? 2 : 0;
}

function trustPoints(status: TrustStatus): number {
  return status === "verified" ? 22 : status === "pending" || status === "reverification" ? 8 : 0;
}

/**
 * Score only evidence the product already has. This is a routing signal, not
 * an identity, safety, or behaviour guarantee and must be shown as such.
 */
export function computeProfileQuality(
  input: ProfileQualityInput,
  now = Date.now(),
): ProfileQualitySignal {
  let score = trustPoints(input.trustStatus);
  const reasons: QualityReason[] = [];
  if (input.trustStatus === "verified") reasons.push("trust");
  if (input.ageConfirmed) {
    score += 16;
    reasons.push("age");
  }
  if (input.consentConfirmed) {
    score += 16;
    reasons.push("consent");
  }
  if (input.photosUnique) {
    score += 14;
    reasons.push("photos");
  }
  if (input.videoFresh) {
    score += 12;
    reasons.push("video");
  }
  const fresh = freshness(input.updatedAt, now);
  if (fresh) {
    score += fresh;
    reasons.push("freshness");
  }
  if (input.responseMinutes != null && Number.isFinite(input.responseMinutes)) {
    score +=
      input.responseMinutes <= 15
        ? 8
        : input.responseMinutes <= 60
          ? 5
          : input.responseMinutes <= 240
            ? 2
            : 0;
    if (input.responseMinutes <= 240) reasons.push("response");
  }
  if (input.availability === "available") {
    score += 6;
    reasons.push("availability");
  } else if (input.availability === "limited") {
    score += 3;
    reasons.push("availability");
  }
  const bounded = Math.max(0, Math.min(100, score));
  return {
    score: bounded,
    band: bounded >= 70 ? "strong" : bounded >= 40 ? "standard" : "needs_review",
    routingBoost: Math.round((bounded - 50) / 4),
    reasons,
  };
}

export type CityLiquidityInput = {
  citySlug: string;
  publishedProfiles: number;
  availableProfiles: number;
  leads: number;
  completedLeads: number;
  lostLeads: number;
};

export type CityLiquiditySignal = CityLiquidityInput & {
  score: number;
  tier: "healthy" | "watch" | "thin";
  demandSupplyRatio: number | null;
  completionRate: number | null;
};

/** Aggregate city health; no individual or sensitive data enters the metric. */
export function computeCityLiquidity(input: CityLiquidityInput): CityLiquiditySignal {
  const supply = Math.max(0, input.publishedProfiles);
  const available = Math.max(0, Math.min(supply, input.availableProfiles));
  const leads = Math.max(0, input.leads);
  const completed = Math.max(0, Math.min(leads, input.completedLeads));
  const lost = Math.max(0, Math.min(leads, input.lostLeads));
  const demandSupplyRatio = supply ? leads / supply : null;
  const completionRate = leads ? completed / leads : null;
  const availabilityRate = supply ? available / supply : 0;
  const score = Math.round(
    Math.min(
      100,
      availabilityRate * 40 +
        Math.min(1, (demandSupplyRatio ?? 0) / 2) * 30 +
        (completionRate ?? 0) * 30 -
        Math.min(20, lost * 2),
    ),
  );
  return {
    ...input,
    publishedProfiles: supply,
    availableProfiles: available,
    leads,
    completedLeads: completed,
    lostLeads: lost,
    score: Math.max(0, score),
    tier: score >= 65 ? "healthy" : score >= 35 ? "watch" : "thin",
    demandSupplyRatio,
    completionRate,
  };
}

export type FlexibleWindow = { date: string; status: "available" | "limited" | "unknown" };

/**
 * Suggest only nearby explicit windows. The result never turns an unknown
 * calendar state into a promise of availability.
 */
export function suggestFlexibleWindows(
  requestedDate: string,
  windows: readonly FlexibleWindow[],
  radiusDays = 2,
): readonly FlexibleWindow[] {
  const requested = new Date(`${requestedDate}T12:00:00Z`).getTime();
  if (!Number.isFinite(requested) || radiusDays < 0) return [];
  return windows
    .filter((window) => {
      const date = new Date(`${window.date}T12:00:00Z`).getTime();
      const distance = Math.abs(date - requested) / DAY;
      return (
        Number.isFinite(date) &&
        distance > 0 &&
        distance <= radiusDays &&
        window.status !== "unknown"
      );
    })
    .sort(
      (a, b) =>
        Math.abs(new Date(`${a.date}T12:00:00Z`).getTime() - requested) -
        Math.abs(new Date(`${b.date}T12:00:00Z`).getTime() - requested),
    );
}
