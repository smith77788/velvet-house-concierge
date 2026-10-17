export type RecoveryInput = {
  outcome: "done" | "lost" | null;
  paymentStatus: "unpaid" | "paid" | "refunded" | "unknown";
  quoteExpired: boolean;
  serviceConfirmed: boolean;
  cancellationReason?: "availability" | "payment" | "guest" | "profile" | "unknown" | null;
};

export type RecoveryDecision = {
  status: "manager_review" | "not_eligible" | "already_refunded";
  reason:
    | "service_not_completed"
    | "availability_failure"
    | "quote_expired"
    | "payment_unconfirmed"
    | "completed"
    | "already_refunded"
    | "insufficient_evidence";
  requiresHumanApproval: boolean;
};

/**
 * Recovery is deliberately a decision aid. It never issues a refund or
 * invents a credit; a manager must approve the action in the existing payment
 * system and the decision must be auditable there.
 */
export function evaluateRecovery(input: RecoveryInput): RecoveryDecision {
  if (input.paymentStatus === "refunded") {
    return { status: "already_refunded", reason: "already_refunded", requiresHumanApproval: false };
  }
  if (input.serviceConfirmed || input.outcome === "done") {
    return { status: "not_eligible", reason: "completed", requiresHumanApproval: false };
  }
  if (input.paymentStatus === "unpaid") {
    return { status: "not_eligible", reason: "payment_unconfirmed", requiresHumanApproval: false };
  }
  if (input.outcome === "lost" && input.cancellationReason === "availability") {
    return {
      status: "manager_review",
      reason: "availability_failure",
      requiresHumanApproval: true,
    };
  }
  if (input.quoteExpired) {
    return { status: "manager_review", reason: "quote_expired", requiresHumanApproval: true };
  }
  if (input.outcome === "lost") {
    return {
      status: "manager_review",
      reason: "service_not_completed",
      requiresHumanApproval: true,
    };
  }
  return { status: "not_eligible", reason: "insufficient_evidence", requiresHumanApproval: false };
}
