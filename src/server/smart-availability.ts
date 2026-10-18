import crypto from "node:crypto";
import { isDayKey } from "@/lib/calendar";
import { getCity, type Availability } from "@/lib/cities";
import { profileCitySlugs } from "@/lib/profile-locations";
import { availabilityForCityOnDate, type MultiCityAvailability } from "@/server/availability";
import { planMultiCityItinerary, type MultiCityPlannerResult } from "./multi-city-planner";

/** A fresh snapshot is required before the graph can say that a date is free. */
export const SMART_AVAILABILITY_MAX_AGE_MS = 15 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 60 * 1000;

export type SmartAvailabilityLeg = {
  citySlug: string;
  date: string;
  /** Optional explicit instants let the existing planner validate transfers. */
  startAt?: string;
  endAt?: string;
};

export type SmartAvailabilityQuery = {
  legs: readonly SmartAvailabilityLeg[];
  transferBufferMinutes?: number;
};

/** The source contract is imported, never redefined or written by this slice. */
export type SmartAvailabilitySnapshot = {
  contract: MultiCityAvailability;
  checkedAt: string | null;
  busyDays?: readonly string[];
};

export type SmartAvailabilityProfile = {
  id: string;
  citySlug: string;
  locations?: readonly { citySlug: string }[];
  status?: string | null;
  private?: boolean;
  closed?: boolean;
  travelAvailable?: boolean;
  /** Legacy status is context only; it can never create a confirmed result. */
  availability?: Availability;
  snapshot?: SmartAvailabilitySnapshot | null;
};

export type SmartAvailabilityReasonCode =
  | "confirmed_city_date"
  | "travel_requires_confirmation"
  | "availability_limited"
  | "availability_not_checked"
  | "stale_availability"
  | "invalid_snapshot"
  | "busy_on_date"
  | "city_not_served"
  | "travel_not_supported"
  | "closed_profile"
  | "not_published"
  | "invalid_query"
  | "transfer_conflict"
  | "no_current_match";

export type SmartAvailabilityCandidateState = "confirmed" | "needs_confirmation";

export type SmartAvailabilityCandidate = {
  profileId: string;
  state: SmartAvailabilityCandidateState;
  legIndexes: number[];
  explanation: {
    key: "availability.confirmed" | "availability.concierge_confirmation";
    reasons: SmartAvailabilityReasonCode[];
  };
};

export type SmartAvailabilityExclusion = {
  profileId: string;
  legIndexes: number[];
  reason: SmartAvailabilityReasonCode;
};

export type SmartAvailabilityGraphNode = {
  legIndex: number;
  citySlug: string;
  date: string;
};

export type SmartAvailabilityGraphEdge = {
  fromLegIndex: number;
  toLegIndex: number;
  kind: "same_city" | "travel_required";
  state: "compatible" | "needs_confirmation" | "conflict";
};

export type SmartAvailabilityGraph = {
  nodes: SmartAvailabilityGraphNode[];
  edges: SmartAvailabilityGraphEdge[];
  planner: Pick<MultiCityPlannerResult, "status" | "issues"> | null;
};

export type SmartAvailabilityResult = {
  version: "smart-availability-v1";
  queryKey: string;
  status: "confirmed" | "needs_confirmation" | "no_match" | "invalid";
  graph: SmartAvailabilityGraph;
  candidates: SmartAvailabilityCandidate[];
  excluded: SmartAvailabilityExclusion[];
  fallback: {
    kind: "concierge";
    reason: "invalid_query" | "no_current_match" | "transfer_conflict";
  } | null;
};

type NormalizedQuery = {
  legs: { citySlug: string; date: string; startAt: string | null; endAt: string | null }[];
  transferBufferMinutes: number;
};

function normalizedQuery(query: SmartAvailabilityQuery): NormalizedQuery {
  const legs = Array.isArray(query.legs)
    ? query.legs.map((leg) => ({
        citySlug: typeof leg?.citySlug === "string" ? leg.citySlug.trim().toLowerCase() : "",
        date: typeof leg?.date === "string" ? leg.date.trim() : "",
        startAt: typeof leg?.startAt === "string" ? leg.startAt.trim() || null : null,
        endAt: typeof leg?.endAt === "string" ? leg.endAt.trim() || null : null,
      }))
    : [];
  const rawBuffer = query.transferBufferMinutes;
  const transferBufferMinutes =
    typeof rawBuffer === "number" && Number.isFinite(rawBuffer)
      ? Math.max(0, Math.round(rawBuffer))
      : 120;
  return { legs, transferBufferMinutes };
}

function canonicalQuery(query: NormalizedQuery): string {
  return JSON.stringify({
    legs: query.legs,
    defaultTransferBufferMinutes: query.transferBufferMinutes,
  });
}

/** Stable across retries, ordering of object keys, and evaluation time. */
export function smartAvailabilityQueryKey(query: SmartAvailabilityQuery): string {
  return `smart-availability:${crypto
    .createHash("sha256")
    .update(canonicalQuery(normalizedQuery(query)))
    .digest("hex")}`;
}

function validLegs(query: NormalizedQuery): boolean {
  return (
    query.legs.length > 0 &&
    query.legs.every((leg) => !!getCity(leg.citySlug) && isDayKey(leg.date))
  );
}

function plannerFor(query: NormalizedQuery): MultiCityPlannerResult | null {
  const withTimes = query.legs.every((leg) => leg.startAt !== null && leg.endAt !== null);
  if (!withTimes) return null;
  return planMultiCityItinerary({
    defaultTransferBufferMinutes: query.transferBufferMinutes,
    legs: query.legs.map((leg) => ({
      citySlug: leg.citySlug,
      startAt: leg.startAt!,
      endAt: leg.endAt!,
    })),
  });
}

function graphFor(
  query: NormalizedQuery,
  planner: MultiCityPlannerResult | null,
): SmartAvailabilityGraph {
  const nodes = query.legs.map((leg, legIndex) => ({
    legIndex,
    citySlug: leg.citySlug,
    date: leg.date,
  }));
  const edges: SmartAvailabilityGraphEdge[] = [];
  for (let index = 1; index < nodes.length; index += 1) {
    const previous = nodes[index - 1];
    const current = nodes[index];
    if (previous.citySlug === current.citySlug) {
      edges.push({
        fromLegIndex: previous.legIndex,
        toLegIndex: current.legIndex,
        kind: "same_city",
        state: "compatible",
      });
      continue;
    }
    const transferConflict = planner?.issues.some(
      (issue) =>
        issue.code === "overlap" ||
        issue.code === "transfer_buffer" ||
        issue.code === "timezone_mismatch",
    );
    edges.push({
      fromLegIndex: previous.legIndex,
      toLegIndex: current.legIndex,
      kind: "travel_required",
      state: transferConflict ? "conflict" : "needs_confirmation",
    });
  }
  return {
    nodes,
    edges,
    planner: planner ? { status: planner.status, issues: planner.issues } : null,
  };
}

function freshness(
  snapshot: SmartAvailabilitySnapshot | null | undefined,
  nowMs: number,
  maxAgeMs: number,
): "fresh" | "stale" | "invalid" {
  if (!snapshot || !snapshot.contract || !snapshot.checkedAt) return "stale";
  const checkedMs = Date.parse(snapshot.checkedAt);
  if (!Number.isFinite(checkedMs) || checkedMs > nowMs + MAX_FUTURE_SKEW_MS) return "invalid";
  return nowMs - checkedMs <= maxAgeMs ? "fresh" : "stale";
}

function hasExplicitDateWindow(
  contract: MultiCityAvailability,
  citySlug: string,
  date: string,
): boolean {
  return contract.windows.some(
    (window) =>
      window.citySlug === citySlug &&
      window.from <= date &&
      (window.to === null || date <= window.to),
  );
}

function uniqueSorted(values: SmartAvailabilityReasonCode[]): SmartAvailabilityReasonCode[] {
  return [...new Set(values)].sort();
}

function exclusion(
  profileId: string,
  legIndexes: number[],
  reason: SmartAvailabilityReasonCode,
): SmartAvailabilityExclusion {
  return { profileId, legIndexes: [...legIndexes].sort((a, b) => a - b), reason };
}

function invalidResult(queryKey: string, graph: SmartAvailabilityGraph): SmartAvailabilityResult {
  return {
    version: "smart-availability-v1",
    queryKey,
    status: "invalid",
    graph,
    candidates: [],
    excluded: [],
    fallback: { kind: "concierge", reason: "invalid_query" },
  };
}

/**
 * Evaluate a snapshot without turning a catalogue hint into a promise.
 * Missing/stale data is a reason to ask the concierge, never a reason to say
 * that a profile is free.
 */
export function buildSmartAvailabilityGraph(input: {
  query: SmartAvailabilityQuery;
  profiles: readonly SmartAvailabilityProfile[];
  now?: Date | string | number;
  maxAgeMs?: number;
}): SmartAvailabilityResult {
  const normalized = normalizedQuery(input.query);
  const queryKey = smartAvailabilityQueryKey(input.query);
  const nowMs =
    input.now instanceof Date ? input.now.getTime() : new Date(input.now ?? Date.now()).getTime();
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const maxAgeMs =
    typeof input.maxAgeMs === "number" && Number.isFinite(input.maxAgeMs) && input.maxAgeMs >= 0
      ? input.maxAgeMs
      : SMART_AVAILABILITY_MAX_AGE_MS;
  const planner = plannerFor(normalized);
  const graph = graphFor(normalized, planner);
  if (!validLegs(normalized) || (planner && planner.status === "conflict")) {
    return invalidResult(queryKey, graph);
  }

  const candidates: SmartAvailabilityCandidate[] = [];
  const excluded: SmartAvailabilityExclusion[] = [];
  for (const profile of [...input.profiles].sort((a, b) => a.id.localeCompare(b.id))) {
    const allLegIndexes = normalized.legs.map((_, index) => index);
    if (profile.status !== "published") {
      excluded.push(exclusion(profile.id, allLegIndexes, "not_published"));
      continue;
    }
    if (profile.private === true || profile.closed === true) {
      excluded.push(exclusion(profile.id, allLegIndexes, "closed_profile"));
      continue;
    }
    const freshnessState = freshness(profile.snapshot, safeNow, maxAgeMs);
    if (freshnessState !== "fresh") {
      excluded.push(
        exclusion(
          profile.id,
          allLegIndexes,
          freshnessState === "stale" ? "stale_availability" : "invalid_snapshot",
        ),
      );
      continue;
    }

    const snapshot = profile.snapshot!;
    const locations = profileCitySlugs({
      citySlug: profile.citySlug,
      locations: profile.locations ? [...profile.locations] : undefined,
    });
    const busyDays = new Set(snapshot.busyDays ?? []);
    const reasons: SmartAvailabilityReasonCode[] = [];
    const needsConfirmation = new Set<number>();
    let rejected: SmartAvailabilityExclusion | null = null;
    for (const [legIndex, leg] of normalized.legs.entries()) {
      const servesCity = locations.includes(leg.citySlug);
      const travel = !servesCity && profile.travelAvailable === true;
      if (!servesCity && !travel) {
        rejected = exclusion(profile.id, [legIndex], "city_not_served");
        break;
      }
      if (busyDays.has(leg.date)) {
        rejected = exclusion(profile.id, [legIndex], "busy_on_date");
        break;
      }
      if (!hasExplicitDateWindow(snapshot.contract, leg.citySlug, leg.date)) {
        needsConfirmation.add(legIndex);
        reasons.push("availability_not_checked");
      } else {
        const status = availabilityForCityOnDate(snapshot.contract, leg.citySlug, leg.date);
        if (status === "unavailable") {
          rejected = exclusion(profile.id, [legIndex], "city_not_served");
          break;
        }
        if (status === "limited") {
          needsConfirmation.add(legIndex);
          reasons.push("availability_limited");
        } else {
          reasons.push("confirmed_city_date");
        }
      }
      if (travel) {
        needsConfirmation.add(legIndex);
        reasons.push("travel_requires_confirmation");
      }
    }
    if (rejected) {
      excluded.push(rejected);
      continue;
    }
    if (graph.edges.some((edge) => edge.state === "conflict")) {
      excluded.push(exclusion(profile.id, allLegIndexes, "transfer_conflict"));
      continue;
    }
    if (graph.edges.some((edge) => edge.kind === "travel_required")) {
      needsConfirmation.add(0);
      reasons.push("travel_requires_confirmation");
    }
    const state: SmartAvailabilityCandidateState = needsConfirmation.size
      ? "needs_confirmation"
      : "confirmed";
    candidates.push({
      profileId: profile.id,
      state,
      legIndexes: allLegIndexes,
      explanation: {
        key:
          state === "confirmed" ? "availability.confirmed" : "availability.concierge_confirmation",
        reasons: uniqueSorted(reasons),
      },
    });
  }

  candidates.sort(
    (a, b) =>
      Number(b.state === "confirmed") - Number(a.state === "confirmed") ||
      a.profileId.localeCompare(b.profileId),
  );
  const confirmed = candidates.some((candidate) => candidate.state === "confirmed");
  const status: SmartAvailabilityResult["status"] = confirmed
    ? "confirmed"
    : candidates.length
      ? "needs_confirmation"
      : "no_match";
  return {
    version: "smart-availability-v1",
    queryKey,
    status,
    graph,
    candidates,
    excluded: excluded.sort(
      (a, b) => a.profileId.localeCompare(b.profileId) || a.reason.localeCompare(b.reason),
    ),
    fallback: status === "no_match" ? { kind: "concierge", reason: "no_current_match" } : null,
  };
}

/** A caller-facing fallback for a missing database or unavailable graph source. */
export function safeSmartAvailabilityFallback(
  query: SmartAvailabilityQuery,
): SmartAvailabilityResult {
  const queryKey = smartAvailabilityQueryKey(query);
  const normalized = normalizedQuery(query);
  return {
    version: "smart-availability-v1",
    queryKey,
    status: "needs_confirmation",
    graph: graphFor(normalized, null),
    candidates: [],
    excluded: [],
    fallback: { kind: "concierge", reason: "no_current_match" },
  };
}
