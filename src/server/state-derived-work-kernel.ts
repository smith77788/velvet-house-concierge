import crypto from "node:crypto";
import type { CaseTruthBlocker, CaseTruthSnapshot } from "./case-truth";

/**
 * S4 State-Derived Work Kernel.
 *
 * This is a pure, fail-closed decision layer. It derives one safe next action
 * from a server-owned Case Truth snapshot and a small set of redacted workflow
 * states. It does not authorize mutations; every executor must re-read the
 * current case and enforce its own permissions transactionally.
 */

export const WORK_KERNEL_POLICY_VERSION = "kernel-1";
export const DEFAULT_WORK_ACTION_TTL_MS = 5 * 60 * 1_000;
export const MAX_WORK_ACTION_TTL_MS = 15 * 60 * 1_000;

export const WORK_SURFACES = ["mini_app", "manager", "bot"] as const;
export type WorkSurface = (typeof WORK_SURFACES)[number];

export const WORK_ACTION_CODES = [
  "request_clarification",
  "review_contradiction",
  "show_options",
  "request_disclosure",
  "pay",
  "confirm",
  "cancel",
  "contact_manager",
  "no_action",
] as const;
export type WorkActionCode = (typeof WORK_ACTION_CODES)[number];

export type WorkActionStatus = "available" | "blocked" | "hidden";
export type WorkActionOwner = "guest" | "manager" | "system";
export type WorkPermission = "none" | "request_room" | "moderation" | "payments";

export type WorkDisclosureState = "not_required" | "current" | "missing" | "expired" | "revoked";
export type WorkQuoteState = "not_required" | "bound" | "missing" | "expired";
export type WorkServiceContractState = "not_required" | "current" | "missing" | "expired";
export type WorkPaymentState = "not_required" | "pending" | "verified" | "failed";
export type WorkContradictionState = "none" | "open" | "resolved" | "dismissed";

export type StateDerivedWorkInput = {
  snapshot: CaseTruthSnapshot;
  disclosure: WorkDisclosureState;
  quote: WorkQuoteState;
  serviceContract: WorkServiceContractState;
  payment: WorkPaymentState;
  contradiction: WorkContradictionState;
  policyVersion?: string;
  actionTtlMs?: number;
};

export type DerivedWorkAction = {
  code: WorkActionCode;
  status: WorkActionStatus;
  reasonCodes: readonly string[];
  caseVersion: number;
  actionToken: string | null;
  owner: WorkActionOwner;
  slaMinutes: number | null;
  requiredPermission: WorkPermission;
  expiresAt: string;
};

export type StateDerivedWorkPlan = {
  caseId: string;
  caseVersion: number;
  evaluatedAt: string;
  policyVersion: string;
  primary: DerivedWorkAction;
  actions: readonly DerivedWorkAction[];
};

export type StateDerivedWorkProjection = StateDerivedWorkPlan & {
  surface: WorkSurface;
  copy: { title: string; description: string };
};

export type WorkActionValidation =
  | { ok: true; action: DerivedWorkAction }
  | {
      ok: false;
      reason: "STALE_CASE" | "ACTION_NOT_FOUND" | "ACTION_BLOCKED" | "TOKEN_MISMATCH" | "EXPIRED";
    };

export class StateDerivedWorkKernelError extends Error {
  constructor(
    public readonly code:
      | "CASE_ID_REQUIRED"
      | "CASE_VERSION_INVALID"
      | "EVALUATED_AT_INVALID"
      | "POLICY_VERSION_INVALID"
      | "ACTION_TTL_INVALID"
      | "CASE_TRUTH_INVALID"
      | "WORKFLOW_STATE_INVALID",
  ) {
    super(code);
    this.name = "StateDerivedWorkKernelError";
  }
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function validateInput(input: StateDerivedWorkInput): {
  policyVersion: string;
  actionTtlMs: number;
  evaluatedAtMs: number;
  expiresAt: string;
} {
  const caseId = input.snapshot.caseId.trim();
  if (!caseId) throw new StateDerivedWorkKernelError("CASE_ID_REQUIRED");
  if (!Number.isInteger(input.snapshot.version) || input.snapshot.version < 1) {
    throw new StateDerivedWorkKernelError("CASE_VERSION_INVALID");
  }
  const evaluatedAtMs = Date.parse(input.snapshot.evaluatedAt);
  if (!Number.isFinite(evaluatedAtMs)) {
    throw new StateDerivedWorkKernelError("EVALUATED_AT_INVALID");
  }
  const blockers = input.snapshot.blockers;
  const hasHardBlocker = blockers.some((item) => item.severity === "blocked");
  if (
    (input.snapshot.decision === "ready" && blockers.length > 0) ||
    (input.snapshot.decision === "needs_review" && (blockers.length === 0 || hasHardBlocker)) ||
    (input.snapshot.decision === "blocked" && !hasHardBlocker)
  ) {
    throw new StateDerivedWorkKernelError("CASE_TRUTH_INVALID");
  }
  const policyVersion = (input.policyVersion ?? WORK_KERNEL_POLICY_VERSION).trim();
  if (!policyVersion || policyVersion.length > 80) {
    throw new StateDerivedWorkKernelError("POLICY_VERSION_INVALID");
  }
  const actionTtlMs = input.actionTtlMs ?? DEFAULT_WORK_ACTION_TTL_MS;
  if (
    !Number.isInteger(actionTtlMs) ||
    actionTtlMs < 1_000 ||
    actionTtlMs > MAX_WORK_ACTION_TTL_MS
  ) {
    throw new StateDerivedWorkKernelError("ACTION_TTL_INVALID");
  }
  if (
    !["not_required", "current", "missing", "expired", "revoked"].includes(input.disclosure) ||
    !["not_required", "bound", "missing", "expired"].includes(input.quote) ||
    !["not_required", "current", "missing", "expired"].includes(input.serviceContract) ||
    !["not_required", "pending", "verified", "failed"].includes(input.payment) ||
    !["none", "open", "resolved", "dismissed"].includes(input.contradiction)
  ) {
    throw new StateDerivedWorkKernelError("WORKFLOW_STATE_INVALID");
  }
  return {
    policyVersion,
    actionTtlMs,
    evaluatedAtMs,
    expiresAt: new Date(evaluatedAtMs + actionTtlMs).toISOString(),
  };
}

function token(input: StateDerivedWorkInput, policyVersion: string, code: WorkActionCode): string {
  return `wk_${sha256(
    [input.snapshot.caseId.trim(), input.snapshot.version, policyVersion, code].join("|"),
  ).slice(0, 48)}`;
}

function action(
  input: StateDerivedWorkInput,
  policyVersion: string,
  expiresAt: string,
  details: Omit<DerivedWorkAction, "caseVersion" | "actionToken" | "expiresAt">,
): DerivedWorkAction {
  return {
    ...details,
    caseVersion: input.snapshot.version,
    actionToken: details.status === "available" ? token(input, policyVersion, details.code) : null,
    expiresAt,
  };
}

function blockerReason(blocker: CaseTruthBlocker): string {
  return `blocker:${blocker.code}`;
}

function firstBlocker(input: StateDerivedWorkInput): CaseTruthBlocker | null {
  return input.snapshot.blockers[0] ?? null;
}

function reviewAction(
  input: StateDerivedWorkInput,
  policyVersion: string,
  expiresAt: string,
  blocker: CaseTruthBlocker,
): DerivedWorkAction {
  const reasonCodes = ["case_review_required", blockerReason(blocker)];
  if (blocker.code === "trust_review" || blocker.code === "consent_review") {
    return action(input, policyVersion, expiresAt, {
      code: "request_disclosure",
      status: "available",
      reasonCodes: [...reasonCodes, `disclosure:${input.disclosure}`],
      owner: "manager",
      slaMinutes: 15,
      requiredPermission: "moderation",
    });
  }
  if (blocker.code === "availability_review" || blocker.code === "planner_review") {
    return action(input, policyVersion, expiresAt, {
      code: "show_options",
      status: "available",
      reasonCodes,
      owner: "guest",
      slaMinutes: 5,
      requiredPermission: "none",
    });
  }
  if (blocker.code === "payment_review") {
    return action(input, policyVersion, expiresAt, {
      code: input.quote === "bound" ? "pay" : "contact_manager",
      status: "available",
      reasonCodes: [...reasonCodes, `quote:${input.quote}`, `payment:${input.payment}`],
      owner: input.quote === "bound" ? "guest" : "manager",
      slaMinutes: input.quote === "bound" ? null : 10,
      requiredPermission: input.quote === "bound" ? "payments" : "moderation",
    });
  }
  return action(input, policyVersion, expiresAt, {
    code: "contact_manager",
    status: "available",
    reasonCodes,
    owner: "manager",
    slaMinutes: 15,
    requiredPermission: "moderation",
  });
}

function cleanStateAction(
  input: StateDerivedWorkInput,
  policyVersion: string,
  expiresAt: string,
): DerivedWorkAction {
  const state = input.snapshot.state.toLowerCase();
  if (["completed", "cancelled", "in_service"].includes(state)) {
    return action(input, policyVersion, expiresAt, {
      code: "no_action",
      status: "hidden",
      reasonCodes: [`terminal_state:${state}`],
      owner: "system",
      slaMinutes: null,
      requiredPermission: "none",
    });
  }
  if (["received", "clarification"].includes(state)) {
    return action(input, policyVersion, expiresAt, {
      code: "request_clarification",
      status: "available",
      reasonCodes: [`state:${state}`],
      owner: "guest",
      slaMinutes: 5,
      requiredPermission: "request_room",
    });
  }
  if (["matching", "availability"].includes(state)) {
    return action(input, policyVersion, expiresAt, {
      code: "show_options",
      status: "available",
      reasonCodes: [`state:${state}`],
      owner: "guest",
      slaMinutes: 5,
      requiredPermission: "none",
    });
  }
  if (["quote", "payment"].includes(state)) {
    if (input.quote !== "bound") {
      return action(input, policyVersion, expiresAt, {
        code: "contact_manager",
        status: "available",
        reasonCodes: [`state:${state}`, `quote:${input.quote}`],
        owner: "manager",
        slaMinutes: 10,
        requiredPermission: "moderation",
      });
    }
    if (input.payment !== "verified") {
      return action(input, policyVersion, expiresAt, {
        code: "pay",
        status: "available",
        reasonCodes: [`state:${state}`, `payment:${input.payment}`],
        owner: "guest",
        slaMinutes: null,
        requiredPermission: "payments",
      });
    }
    if (input.serviceContract !== "current") {
      return action(input, policyVersion, expiresAt, {
        code: "contact_manager",
        status: "available",
        reasonCodes: [`state:${state}`, `service_contract:${input.serviceContract}`],
        owner: "manager",
        slaMinutes: 10,
        requiredPermission: "moderation",
      });
    }
    return action(input, policyVersion, expiresAt, {
      code: "confirm",
      status: "available",
      reasonCodes: [`state:${state}`, "payment:verified", "service_contract:current"],
      owner: "manager",
      slaMinutes: 5,
      requiredPermission: "moderation",
    });
  }
  return action(input, policyVersion, expiresAt, {
    code: "contact_manager",
    status: "available",
    reasonCodes: [`state:${state}`, "state:unknown"],
    owner: "manager",
    slaMinutes: 15,
    requiredPermission: "moderation",
  });
}

export function deriveStateWorkKernel(input: StateDerivedWorkInput): StateDerivedWorkPlan {
  const { policyVersion, expiresAt } = validateInput(input);
  const blocker = firstBlocker(input);
  const primary =
    input.contradiction === "open"
      ? action(input, policyVersion, expiresAt, {
          code: "review_contradiction",
          status: "available",
          reasonCodes: ["case_review_required", "contradiction:open"],
          owner: "manager",
          slaMinutes: 15,
          requiredPermission: "moderation",
        })
      : blocker
        ? reviewAction(input, policyVersion, expiresAt, blocker)
        : cleanStateAction(input, policyVersion, expiresAt);
  return {
    caseId: input.snapshot.caseId.trim(),
    caseVersion: input.snapshot.version,
    evaluatedAt: input.snapshot.evaluatedAt,
    policyVersion,
    primary,
    actions: [primary],
  };
}

const COPY: Record<WorkActionCode, Record<WorkSurface, StateDerivedWorkProjection["copy"]>> = {
  request_clarification: {
    mini_app: { title: "Clarify request", description: "Add the missing request details." },
    manager: { title: "Request clarification", description: "Ask for the missing case details." },
    bot: { title: "Clarify request", description: "A few details are still needed." },
  },
  review_contradiction: {
    mini_app: {
      title: "Review needed",
      description: "A manager must review conflicting information.",
    },
    manager: {
      title: "Review contradiction",
      description: "Resolve the conflicting case evidence.",
    },
    bot: { title: "Manager review", description: "A manager will review the case." },
  },
  show_options: {
    mini_app: { title: "See safe options", description: "Review the currently available options." },
    manager: { title: "Show options", description: "Review options without creating a hold." },
    bot: { title: "Show options", description: "I can show the available options next." },
  },
  request_disclosure: {
    mini_app: {
      title: "Verification review",
      description: "A manager must refresh the required verification.",
    },
    manager: {
      title: "Request disclosure",
      description: "Issue the approved, purpose-bound claim.",
    },
    bot: {
      title: "Verification review",
      description: "A manager needs to refresh the required check.",
    },
  },
  pay: {
    mini_app: { title: "Pay securely", description: "Use the bound quote and payment reference." },
    manager: {
      title: "Payment pending",
      description: "The guest can pay against the locked quote.",
    },
    bot: { title: "Payment", description: "The next step is payment against the locked quote." },
  },
  confirm: {
    mini_app: {
      title: "Confirm request",
      description: "The reviewed request is ready for confirmation.",
    },
    manager: {
      title: "Confirm request",
      description: "Re-check the current case before confirming.",
    },
    bot: {
      title: "Ready to confirm",
      description: "The manager can confirm after a final re-check.",
    },
  },
  cancel: {
    mini_app: {
      title: "Cancel request",
      description: "Cancel only if the current terms no longer work.",
    },
    manager: { title: "Cancel request", description: "Cancel with an auditable reason." },
    bot: {
      title: "Cancel request",
      description: "I can pass a cancellation request to the manager.",
    },
  },
  contact_manager: {
    mini_app: {
      title: "Contact concierge",
      description: "A manager needs to review the current state.",
    },
    manager: { title: "Manager review", description: "Resolve the blocker before continuing." },
    bot: { title: "Concierge review", description: "I am sending this to the concierge team." },
  },
  no_action: {
    mini_app: { title: "No action", description: "This request has no pending action." },
    manager: { title: "No action", description: "This case has no pending action." },
    bot: { title: "No action", description: "There is no pending action." },
  },
};

/** Surface copy may differ, but decision fields remain byte-for-byte identical. */
export function projectStateWorkKernel(
  plan: StateDerivedWorkPlan,
  surface: WorkSurface,
): StateDerivedWorkProjection {
  const primary = plan.primary;
  return {
    ...plan,
    surface,
    copy: COPY[primary.code][surface],
  };
}

/**
 * Validate a proposed action against the same immutable decision that produced
 * its token. This is a preflight only; the real executor must still re-read
 * server state inside its transaction before performing a side effect.
 */
export function validateStateWorkAction(
  plan: StateDerivedWorkPlan,
  input: {
    actionCode: WorkActionCode;
    actionToken: string;
    expectedCaseVersion: number;
  },
  now = new Date(),
): WorkActionValidation {
  if (input.expectedCaseVersion !== plan.caseVersion) return { ok: false, reason: "STALE_CASE" };
  const action = plan.actions.find((candidate) => candidate.code === input.actionCode);
  if (!action) return { ok: false, reason: "ACTION_NOT_FOUND" };
  if (action.status !== "available" || !action.actionToken) {
    return { ok: false, reason: "ACTION_BLOCKED" };
  }
  if (action.actionToken !== input.actionToken) {
    return { ok: false, reason: "TOKEN_MISMATCH" };
  }
  if (!Number.isFinite(now.getTime()) || Date.parse(action.expiresAt) <= now.getTime()) {
    return { ok: false, reason: "EXPIRED" };
  }
  return { ok: true, action };
}
