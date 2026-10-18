import type { TrustStatus } from "./trust-policy";

/**
 * Explicit, user-controlled constraints used by matching and request review.
 * Nothing is inferred from a user's identity, language, or browsing history.
 */
export type PreferenceConstraints = {
  citySlugs?: readonly string[];
  languages?: readonly string[];
  travelAllowed?: boolean;
  minimumTrust?: "any" | "partial" | "verified";
  maxPriceMinor?: number | null;
  currency?: string | null;
};

export type FirewallProfile = {
  citySlugs: readonly string[];
  languages: readonly string[];
  travelAvailable: boolean;
  availability: "available" | "limited" | "unavailable";
  trustStatus: TrustStatus;
  priceFromMinor?: number | null;
  priceCurrency?: string | null;
};

export type PreferenceDecision = {
  allowed: boolean;
  blockers: readonly PreferenceBlocker[];
  matches: readonly PreferenceMatch[];
};

type PreferenceBlocker = "city" | "language" | "travel" | "availability" | "trust" | "price";
type PreferenceMatch = "city" | "language" | "travel" | "trust" | "price";

const normalize = (value: string | null | undefined) =>
  (value ?? "").normalize("NFKC").trim().toLocaleLowerCase();

function unique(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map(normalize).filter(Boolean))];
}

function trustRank(status: TrustStatus): number {
  return status === "verified" ? 2 : status === "pending" || status === "reverification" ? 1 : 0;
}

function validMaxPrice(value: number | null | undefined): boolean {
  return value == null || (Number.isSafeInteger(value) && value > 0);
}

/**
 * Apply hard filters before ranking. A blocked result is never silently
 * replaced by a weaker match; the concierge can explicitly offer an
 * alternative later. Missing price data never counts as a price match.
 */
export function evaluatePreferenceFirewall(
  profile: FirewallProfile,
  constraints: PreferenceConstraints = {},
): PreferenceDecision {
  const blockers: PreferenceBlocker[] = [];
  const matches: PreferenceMatch[] = [];
  const cities = unique(constraints.citySlugs);
  const languages = unique(constraints.languages);

  if (cities.length) {
    const cityMatch = cities.some((city) => profile.citySlugs.map(normalize).includes(city));
    if (cityMatch) matches.push("city");
    else if (constraints.travelAllowed !== true || !profile.travelAvailable) blockers.push("city");
    else matches.push("travel");
  }

  if (languages.length) {
    const languageMatch = languages.some((language) =>
      profile.languages.map(normalize).includes(language),
    );
    if (languageMatch) matches.push("language");
    else blockers.push("language");
  }

  if (profile.availability === "unavailable") blockers.push("availability");

  const minimumTrust = constraints.minimumTrust ?? "any";
  if (
    minimumTrust !== "any" &&
    trustRank(profile.trustStatus) < (minimumTrust === "verified" ? 2 : 1)
  ) {
    blockers.push("trust");
  } else if (profile.trustStatus === "verified") {
    matches.push("trust");
  }

  const currency = normalize(constraints.currency);
  if (!validMaxPrice(constraints.maxPriceMinor)) blockers.push("price");
  else if (constraints.maxPriceMinor != null) {
    const profileCurrency = normalize(profile.priceCurrency);
    if (
      profile.priceFromMinor == null ||
      !currency ||
      profileCurrency !== currency ||
      profile.priceFromMinor > constraints.maxPriceMinor
    ) {
      blockers.push("price");
    } else {
      matches.push("price");
    }
  }

  return { allowed: blockers.length === 0, blockers, matches };
}

export type DuplicateRequest = {
  actorKey: string;
  profileId?: string | null;
  city?: string | null;
  date?: string | null;
  duration?: string | null;
  language?: string | null;
  createdAt: string | number | Date;
};

export type DuplicateDecision = {
  likelyDuplicate: boolean;
  matchedFields: readonly ("profile" | "city" | "date" | "duration" | "language")[];
  reason: "same_active_request" | "not_enough_overlap" | "outside_window" | "different_actor";
};

const field = (value: string | null | undefined) => normalize(value) || null;

/**
 * Conservative duplicate shield. It only compares explicit request fields
 * from the same authenticated actor and never attempts identity inference.
 */
export function compareRequestDuplicates(
  existing: DuplicateRequest,
  incoming: DuplicateRequest,
  windowMs = 24 * 60 * 60 * 1000,
): DuplicateDecision {
  if (existing.actorKey !== incoming.actorKey) {
    return { likelyDuplicate: false, matchedFields: [], reason: "different_actor" };
  }
  const age = Math.abs(
    new Date(incoming.createdAt).getTime() - new Date(existing.createdAt).getTime(),
  );
  if (!Number.isFinite(age) || age > windowMs) {
    return { likelyDuplicate: false, matchedFields: [], reason: "outside_window" };
  }
  const matchedFields = (
    [
      ["profile", field(existing.profileId), field(incoming.profileId)],
      ["city", field(existing.city), field(incoming.city)],
      ["date", field(existing.date), field(incoming.date)],
      ["duration", field(existing.duration), field(incoming.duration)],
      ["language", field(existing.language), field(incoming.language)],
    ] as const
  )
    .filter(([, a, b]) => a !== null && a === b)
    .map(([name]) => name);
  const substantial =
    matchedFields.includes("profile") ||
    (matchedFields.includes("city") && matchedFields.includes("date"));
  return {
    likelyDuplicate: substantial && matchedFields.length >= 2,
    matchedFields,
    reason: substantial && matchedFields.length >= 2 ? "same_active_request" : "not_enough_overlap",
  };
}

export type PolicyBoundaryInput = {
  countryCode: string;
  citySlug: string;
  requestKind: string;
  ageGateConfirmed: boolean;
  publicationConsentConfirmed: boolean;
};

export type PolicyBoundaryConfig = {
  version: string;
  supportedCountries: readonly string[];
  supportedCities: readonly string[];
  allowedRequestKinds: readonly string[];
};

export type PolicyBoundaryDecision = {
  status: "allowed" | "human_review" | "blocked";
  reasons: readonly PolicyBoundaryReason[];
  policyVersion: string;
};

type PolicyBoundaryReason =
  "unsupported_jurisdiction" | "unsupported_city" | "unsupported_kind" | "age_gate" | "consent";

/**
 * Operational boundary, not legal advice. Unknown or incomplete cases are
 * escalated to a human instead of being silently approved.
 */
export function evaluatePolicyBoundary(
  input: PolicyBoundaryInput,
  config: PolicyBoundaryConfig,
): PolicyBoundaryDecision {
  const reasons: PolicyBoundaryReason[] = [];
  const country = normalize(input.countryCode).toUpperCase();
  const city = normalize(input.citySlug);
  const kind = normalize(input.requestKind);
  if (!config.supportedCountries.map((item) => normalize(item).toUpperCase()).includes(country)) {
    reasons.push("unsupported_jurisdiction");
  }
  if (!config.supportedCities.map(normalize).includes(city)) reasons.push("unsupported_city");
  if (!config.allowedRequestKinds.map(normalize).includes(kind)) reasons.push("unsupported_kind");
  if (!input.ageGateConfirmed) reasons.push("age_gate");
  if (!input.publicationConsentConfirmed) reasons.push("consent");

  const hardBoundary = reasons.some((reason) =>
    ["unsupported_jurisdiction", "unsupported_city", "unsupported_kind"].includes(reason),
  );
  return {
    status: hardBoundary ? "blocked" : reasons.length ? "human_review" : "allowed",
    reasons,
    policyVersion: config.version,
  };
}

export type NotificationPreferences = {
  neutralMode: boolean;
  quietHours?: { from: number; to: number } | null;
  allowedChannels: readonly ("telegram" | "in_app")[];
};

export type NotificationEvent =
  "request_update" | "payment_update" | "safety_checkin" | "account_security";

export type NotificationPlan = {
  suppressed: boolean;
  channels: readonly ("telegram" | "in_app")[];
  title: string;
  body: string;
};

const NEUTRAL_COPY: Record<NotificationEvent, [string, string]> = {
  request_update: ["Club update", "You have an update in your private request."],
  payment_update: ["Club update", "Your payment status has changed."],
  safety_checkin: ["Check-in", "Please confirm that you are okay."],
  account_security: ["Security", "Review a recent security event in the app."],
};

/** No profile names, locations, prices, or contacts are ever put on a lock screen. */
export function buildNotificationPlan(
  event: NotificationEvent,
  preferences: NotificationPreferences,
  localHour: number,
): NotificationPlan {
  const quiet = preferences.quietHours;
  const inQuietHours = quiet
    ? quiet.from <= quiet.to
      ? localHour >= quiet.from && localHour < quiet.to
      : localHour >= quiet.from || localHour < quiet.to
    : false;
  const channels = preferences.allowedChannels.filter(
    (channel) => channel === "in_app" || !inQuietHours,
  );
  const [title, body] = NEUTRAL_COPY[event];
  return { suppressed: channels.length === 0, channels, title, body };
}
