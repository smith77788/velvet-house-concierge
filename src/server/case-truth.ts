/**
 * The first Project Genesis vertical slice: a deterministic, redacted decision
 * snapshot shared by the Mini App and operations. It deliberately has no DB or
 * Telegram dependency so its invariants can be tested before wiring it into a
 * request-room read model.
 */

export type CaseTruthSignalKey = "trust" | "consent" | "availability" | "services";
export type CaseTruthSignalStatus = "verified" | "stale" | "missing" | "rejected";
export type CaseTruthDecision = "ready" | "needs_review" | "blocked";
export type CaseTruthPlannerState =
  "not_requested" | "valid" | "needs_concierge" | "conflict" | "invalid";

export type CaseTruthSignal = {
  key: CaseTruthSignalKey;
  status: CaseTruthSignalStatus;
  source: string;
  observedAt: string;
  validUntil: string | null;
};

export type CaseTruthInput = {
  caseId: string;
  version: number;
  evaluatedAt: string;
  state: string;
  profile: { id: string | null; name: string | null };
  signals: readonly CaseTruthSignal[];
  planner: CaseTruthPlannerState;
  payment: "not_required" | "pending" | "verified" | "failed";
  activeHold: boolean;
  commitmentValidUntil: string | null;
};

export type CaseTruthBlocker = {
  code:
    | "trust_review"
    | "consent_review"
    | "availability_review"
    | "services_review"
    | "planner_review"
    | "hold_required"
    | "commitment_expired"
    | "payment_review";
  severity: "review" | "blocked";
};

export type CaseTruthSnapshot = {
  caseId: string;
  version: number;
  evaluatedAt: string;
  state: string;
  decision: CaseTruthDecision;
  blockers: CaseTruthBlocker[];
  signals: CaseTruthSignal[];
  nextAction: CaseTruthBlocker["code"] | null;
};

export type ClientCaseTruth = Pick<
  CaseTruthSnapshot,
  "caseId" | "version" | "evaluatedAt" | "state" | "decision"
> & {
  profile: { id: string | null; name: string | null };
  nextAction: "reviewing" | "confirming" | "ready" | null;
};

export function isSignalCurrent(signal: CaseTruthSignal, evaluatedAt: string): boolean {
  if (signal.status !== "verified") return false;
  if (!signal.validUntil) return true;
  const expiry = Date.parse(signal.validUntil);
  const at = Date.parse(evaluatedAt);
  return Number.isFinite(expiry) && Number.isFinite(at) && expiry > at;
}

function signalBlocker(
  input: CaseTruthInput,
  key: CaseTruthSignalKey,
  code: CaseTruthBlocker["code"],
): CaseTruthBlocker | null {
  const signal = input.signals.find((item) => item.key === key);
  if (signal && isSignalCurrent(signal, input.evaluatedAt)) return null;
  return { code, severity: signal?.status === "rejected" ? "blocked" : "review" };
}

function addBlocker(blockers: CaseTruthBlocker[], blocker: CaseTruthBlocker | null): void {
  if (blocker && !blockers.some((item) => item.code === blocker.code)) blockers.push(blocker);
}

export function buildCaseTruthSnapshot(input: CaseTruthInput): CaseTruthSnapshot {
  if (!Number.isInteger(input.version) || input.version < 1) {
    throw new Error("case truth version must be a positive integer");
  }
  if (!Number.isFinite(Date.parse(input.evaluatedAt))) {
    throw new Error("case truth evaluatedAt must be an ISO timestamp");
  }

  const blockers: CaseTruthBlocker[] = [];
  addBlocker(blockers, signalBlocker(input, "trust", "trust_review"));
  addBlocker(blockers, signalBlocker(input, "consent", "consent_review"));
  if (["availability", "quote", "payment", "confirmed", "completed"].includes(input.state)) {
    addBlocker(blockers, signalBlocker(input, "availability", "availability_review"));
  }
  addBlocker(blockers, signalBlocker(input, "services", "services_review"));

  if (input.planner === "conflict" || input.planner === "invalid") {
    blockers.push({ code: "planner_review", severity: "blocked" });
  } else if (input.planner === "needs_concierge") {
    blockers.push({ code: "planner_review", severity: "review" });
  }

  if (["quote", "payment", "confirmed"].includes(input.state)) {
    if (!input.activeHold) blockers.push({ code: "hold_required", severity: "blocked" });
  }

  if (
    input.commitmentValidUntil &&
    Date.parse(input.commitmentValidUntil) <= Date.parse(input.evaluatedAt)
  ) {
    blockers.push({ code: "commitment_expired", severity: "blocked" });
  }

  if (input.state === "payment" && input.payment !== "verified") {
    blockers.push({
      code: "payment_review",
      severity: input.payment === "failed" ? "blocked" : "review",
    });
  }

  const decision: CaseTruthDecision = blockers.some((item) => item.severity === "blocked")
    ? "blocked"
    : blockers.length
      ? "needs_review"
      : "ready";

  return {
    caseId: input.caseId,
    version: input.version,
    evaluatedAt: input.evaluatedAt,
    state: input.state,
    decision,
    blockers,
    signals: input.signals.map((signal) => ({ ...signal })),
    nextAction: blockers[0]?.code ?? null,
  };
}

export function toClientCaseTruth(
  snapshot: CaseTruthSnapshot,
  profile: CaseTruthInput["profile"],
): ClientCaseTruth {
  return {
    caseId: snapshot.caseId,
    version: snapshot.version,
    evaluatedAt: snapshot.evaluatedAt,
    state: snapshot.state,
    decision: snapshot.decision,
    profile: { ...profile },
    nextAction:
      snapshot.decision === "ready"
        ? "ready"
        : snapshot.decision === "blocked"
          ? "confirming"
          : "reviewing",
  };
}
