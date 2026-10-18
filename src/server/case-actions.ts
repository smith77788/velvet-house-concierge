import type { CaseTruthBlocker, CaseTruthSnapshot } from "./case-truth";

/**
 * M4: a deterministic operational action plan derived from Case Truth.
 *
 * The plan is a recommendation, never an authorization boundary. Mutations
 * still enforce their own role, state, consent and payment checks server-side.
 */
export type CaseActionCode =
  | "review_trust"
  | "review_consent"
  | "review_availability"
  | "review_services"
  | "review_planner"
  | "create_hold"
  | "confirm_hold"
  | "renew_commitment"
  | "review_payment"
  | "clarify_request"
  | "start_matching"
  | "check_availability"
  | "prepare_quote"
  | "request_payment"
  | "confirm_request"
  | "complete_request"
  | "no_action";

export type CaseAction = {
  code: CaseActionCode;
  severity: "blocked" | "review" | "next" | "done";
  blocker: CaseTruthBlocker["code"] | null;
};

export type CaseActionPlan = {
  caseId: string;
  version: number;
  decision: CaseTruthSnapshot["decision"];
  primary: CaseAction;
  actions: CaseAction[];
};

const BLOCKER_ACTION: Record<CaseTruthBlocker["code"], CaseActionCode> = {
  trust_review: "review_trust",
  consent_review: "review_consent",
  availability_review: "review_availability",
  services_review: "review_services",
  planner_review: "review_planner",
  hold_required: "create_hold",
  commitment_expired: "renew_commitment",
  payment_review: "review_payment",
};

const STATE_ACTION: Partial<Record<CaseTruthSnapshot["state"], CaseActionCode>> = {
  received: "clarify_request",
  clarification: "start_matching",
  matching: "check_availability",
  availability: "prepare_quote",
  quote: "request_payment",
  payment: "confirm_request",
  confirmed: "complete_request",
};

function action(
  code: CaseActionCode,
  severity: CaseAction["severity"],
  blocker: CaseAction["blocker"] = null,
): CaseAction {
  return { code, severity, blocker };
}

/** Build the same next-action contract for admin UI, bot handoff and audits. */
export function buildCaseActionPlan(snapshot: CaseTruthSnapshot): CaseActionPlan {
  const actions = snapshot.blockers.map((blocker) =>
    action(BLOCKER_ACTION[blocker.code], blocker.severity, blocker.code),
  );

  if (actions.length === 0) {
    const next = STATE_ACTION[snapshot.state] ?? "no_action";
    actions.push(action(next, next === "no_action" ? "done" : "next"));
  }

  return {
    caseId: snapshot.caseId,
    version: snapshot.version,
    decision: snapshot.decision,
    primary: actions[0],
    actions,
  };
}
