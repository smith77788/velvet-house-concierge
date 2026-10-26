import type { MatchIntent } from "./match-intent";

export type ConciergeSearch = {
  city?: string;
  date?: string;
  budget?: string;
  services?: string;
  route?: string;
};

export type RequestMissionState = "draft" | "checking" | "route_incomplete" | "ready" | "concierge";

export type RequestMissionOperation =
  "capture_intent" | "scan_catalog" | "complete_route" | "handoff_request";

export type RequestMissionStep = {
  id: "intent" | "signal" | "request";
  state: "complete" | "active" | "waiting";
};

export type RequestMission = {
  state: RequestMissionState;
  operation: RequestMissionOperation;
  canOpenRequest: boolean;
  canShowCatalog: boolean;
  steps: RequestMissionStep[];
};

export type RequestMissionInput = {
  intent: MatchIntent;
  isLoading: boolean;
  hereCount: number;
  travelCount: number;
};

function hasIntent(intent: MatchIntent): boolean {
  return Boolean(
    intent.city !== "all" ||
    intent.date ||
    intent.budget.trim() ||
    intent.services.length > 0 ||
    (intent.legs ?? []).some((leg) => leg.city || leg.date),
  );
}

function hasIncompleteRoute(intent: MatchIntent): boolean {
  // An added leg is an explicit promise that this part of the itinerary will
  // be considered. Treat an entirely blank leg as incomplete too; otherwise
  // the mission can offer a concierge handoff while silently dropping the
  // unfinished segment from the brief.
  return (intent.legs ?? []).some((leg) => !leg.city || !leg.date);
}

/**
 * Derive the client-side request mission from live match inputs and catalog state.
 * This is intentionally a projection, not a booking decision: availability remains
 * unconfirmed until the existing concierge/request-room operations say otherwise.
 */
export function deriveRequestMission(input: RequestMissionInput): RequestMission {
  const { intent, isLoading, hereCount, travelCount } = input;
  const hasContext = hasIntent(intent);
  const incompleteRoute = hasIncompleteRoute(intent);
  const canOpenRequest = hasContext && !incompleteRoute && !isLoading;
  const canShowCatalog = hereCount > 0 || travelCount > 0;

  let state: RequestMissionState = "draft";
  let operation: RequestMissionOperation = "capture_intent";

  if (incompleteRoute) {
    state = "route_incomplete";
    operation = "complete_route";
  } else if (isLoading && hasContext) {
    state = "checking";
    operation = "scan_catalog";
  } else if (hasContext) {
    const needsConcierge =
      intent.city === "all" ||
      Boolean(intent.budget.trim()) ||
      intent.services.length > 0 ||
      (intent.legs?.length ?? 0) > 0 ||
      !canShowCatalog;
    state = needsConcierge ? "concierge" : "ready";
    operation = "handoff_request";
  }

  const intentComplete = hasContext && !incompleteRoute;
  const signalComplete = intentComplete && !isLoading;
  return {
    state,
    operation,
    canOpenRequest,
    canShowCatalog,
    steps: [
      { id: "intent", state: intentComplete ? "complete" : "active" },
      {
        id: "signal",
        state: signalComplete ? "complete" : intentComplete ? "active" : "waiting",
      },
      {
        id: "request",
        state: canOpenRequest ? "active" : "waiting",
      },
    ],
  };
}

/** Keep the single request handoff compatible with the existing /contact flow. */
export function intentToConciergeSearch(intent: MatchIntent): ConciergeSearch {
  const legs = [
    ...(intent.city !== "all" && intent.date ? [{ city: intent.city, date: intent.date }] : []),
    ...(intent.legs ?? []).filter((leg) => leg.city && leg.date),
  ];

  return {
    city: intent.city !== "all" ? intent.city : undefined,
    date: intent.date || undefined,
    budget: intent.budget.trim() || undefined,
    services: intent.services.length ? intent.services.join(",") : undefined,
    route: legs.length > 1 ? legs.map((leg) => `${leg.city}:${leg.date}`).join(",") : undefined,
  };
}
