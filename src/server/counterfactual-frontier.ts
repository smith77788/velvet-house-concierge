/**
 * S2 Counterfactual Alternatives Frontier.
 *
 * This module evaluates a caller-provided, versioned availability snapshot. It
 * is deliberately read-only: it never creates a hold, reservation, payment or
 * booking. A stale snapshot produces no feasible options.
 */

export const FRONTIER_MAX_PROPOSALS = 64;
export const FRONTIER_MAX_LEGS = 4;
export const FRONTIER_MAX_SNAPSHOT_AGE_SECONDS = 120;

export type FrontierUncertainty = "known" | "stale" | "unknown";

export type FrontierLeg = {
  resourceKey: string;
  startAt: string;
  endAt: string;
};

export type FrontierProposal = {
  id: string;
  legs: readonly FrontierLeg[];
  requiredTransferBufferMinutes: number;
  durationMinutes: number;
  riskScore: number;
  uncertainty?: FrontierUncertainty;
};

export type BusyInterval = {
  resourceKey: string;
  startAt: string;
  endAt: string;
};

export type FrontierRejected = {
  id: string;
  reasons: Array<
    | "resource_conflict"
    | "transfer_buffer_conflict"
    | "invalid_order"
    | "stale_snapshot"
    | "unknown_snapshot"
  >;
};

export type FrontierOption = FrontierProposal & {
  proof: {
    snapshotVersion: string;
    busyIntervalsChecked: true;
    transferBufferChecked: true;
    writesPerformed: false;
    simulationOnly: true;
  };
};

export type CounterfactualFrontierInput = {
  snapshotVersion: string;
  snapshotAgeSeconds: number;
  proposals: readonly FrontierProposal[];
  busy: readonly BusyInterval[];
  maxOptions?: number;
};

export type CounterfactualFrontierResult = {
  snapshotVersion: string;
  snapshotAgeSeconds: number;
  freshness: FrontierUncertainty;
  options: FrontierOption[];
  rejected: FrontierRejected[];
  writesPerformed: false;
  simulationOnly: true;
};

export class CounterfactualFrontierError extends Error {
  constructor(
    public readonly code: "INVALID_SNAPSHOT" | "INVALID_PROPOSAL" | "INVALID_BUSY_INTERVAL",
  ) {
    super(code);
    this.name = "CounterfactualFrontierError";
  }
}

function required(value: string, code: CounterfactualFrontierError["code"], max: number): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > max) throw new CounterfactualFrontierError(code);
  return normalized;
}

function instant(value: string, code: CounterfactualFrontierError["code"]): number {
  const parsed = Date.parse(required(value, code, 64));
  if (!Number.isFinite(parsed)) throw new CounterfactualFrontierError(code);
  return parsed;
}

function interval(
  value: FrontierLeg | BusyInterval,
  code: CounterfactualFrontierError["code"],
): { resourceKey: string; start: number; end: number } {
  const resourceKey = required(value.resourceKey, code, 200);
  const start = instant(value.startAt, code);
  const end = instant(value.endAt, code);
  if (start >= end) throw new CounterfactualFrontierError(code);
  return { resourceKey, start, end };
}

function validateProposal(proposal: FrontierProposal): void {
  required(proposal.id, "INVALID_PROPOSAL", 120);
  if (
    !Array.isArray(proposal.legs) ||
    proposal.legs.length < 1 ||
    proposal.legs.length > FRONTIER_MAX_LEGS
  )
    throw new CounterfactualFrontierError("INVALID_PROPOSAL");
  if (
    !Number.isInteger(proposal.requiredTransferBufferMinutes) ||
    proposal.requiredTransferBufferMinutes < 0 ||
    proposal.requiredTransferBufferMinutes > 24 * 60
  )
    throw new CounterfactualFrontierError("INVALID_PROPOSAL");
  if (
    !Number.isFinite(proposal.durationMinutes) ||
    proposal.durationMinutes <= 0 ||
    proposal.durationMinutes > 24 * 60
  )
    throw new CounterfactualFrontierError("INVALID_PROPOSAL");
  if (
    !Number.isFinite(proposal.riskScore) ||
    proposal.riskScore < 0 ||
    proposal.riskScore > 1_000_000
  )
    throw new CounterfactualFrontierError("INVALID_PROPOSAL");
  for (const leg of proposal.legs) interval(leg, "INVALID_PROPOSAL");
}

function overlaps(start: number, end: number, otherStart: number, otherEnd: number): boolean {
  return start < otherEnd && otherStart < end;
}

function orderedLegs(proposal: FrontierProposal): boolean {
  for (let index = 1; index < proposal.legs.length; index += 1) {
    const previous = interval(proposal.legs[index - 1], "INVALID_PROPOSAL");
    const current = interval(proposal.legs[index], "INVALID_PROPOSAL");
    if (current.start < previous.end) return false;
  }
  return true;
}

function reasonsFor(
  proposal: FrontierProposal,
  busy: readonly BusyInterval[],
): FrontierRejected["reasons"] {
  const reasons = new Set<FrontierRejected["reasons"][number]>();
  if (proposal.uncertainty === "stale") reasons.add("stale_snapshot");
  if (proposal.uncertainty === "unknown") reasons.add("unknown_snapshot");
  const isOrdered = orderedLegs(proposal);
  if (!isOrdered) reasons.add("invalid_order");
  for (const leg of proposal.legs) {
    const current = interval(leg, "INVALID_PROPOSAL");
    if (
      busy.some((item) => {
        const occupied = interval(item, "INVALID_BUSY_INTERVAL");
        return (
          occupied.resourceKey === current.resourceKey &&
          overlaps(current.start, current.end, occupied.start, occupied.end)
        );
      })
    )
      reasons.add("resource_conflict");
  }
  for (let index = 1; isOrdered && index < proposal.legs.length; index += 1) {
    const previous = interval(proposal.legs[index - 1], "INVALID_PROPOSAL");
    const current = interval(proposal.legs[index], "INVALID_PROPOSAL");
    const gapMinutes = (current.start - previous.end) / 60_000;
    if (gapMinutes < proposal.requiredTransferBufferMinutes)
      reasons.add("transfer_buffer_conflict");
  }
  return [...reasons];
}

function dominates(left: FrontierProposal, right: FrontierProposal): boolean {
  const noWorse =
    left.durationMinutes <= right.durationMinutes && left.riskScore <= right.riskScore;
  const strictlyBetter =
    left.durationMinutes < right.durationMinutes || left.riskScore < right.riskScore;
  return noWorse && strictlyBetter;
}

function toOption(proposal: FrontierProposal, snapshotVersion: string): FrontierOption {
  return {
    ...proposal,
    proof: {
      snapshotVersion,
      busyIntervalsChecked: true,
      transferBufferChecked: true,
      writesPerformed: false,
      simulationOnly: true,
    },
  };
}

export function simulateCounterfactualFrontier(
  input: CounterfactualFrontierInput,
): CounterfactualFrontierResult {
  const snapshotVersion = required(input.snapshotVersion, "INVALID_SNAPSHOT", 200);
  if (
    !Number.isInteger(input.snapshotAgeSeconds) ||
    input.snapshotAgeSeconds < 0 ||
    input.snapshotAgeSeconds > 24 * 60 * 60
  )
    throw new CounterfactualFrontierError("INVALID_SNAPSHOT");
  if (
    !Array.isArray(input.proposals) ||
    input.proposals.length < 1 ||
    input.proposals.length > FRONTIER_MAX_PROPOSALS
  )
    throw new CounterfactualFrontierError("INVALID_PROPOSAL");
  if (!Array.isArray(input.busy) || input.busy.length > FRONTIER_MAX_PROPOSALS * FRONTIER_MAX_LEGS)
    throw new CounterfactualFrontierError("INVALID_BUSY_INTERVAL");
  const maxOptions = input.maxOptions ?? 5;
  if (!Number.isInteger(maxOptions) || maxOptions < 1 || maxOptions > 20)
    throw new CounterfactualFrontierError("INVALID_PROPOSAL");

  for (const item of input.busy) interval(item, "INVALID_BUSY_INTERVAL");
  for (const proposal of input.proposals) validateProposal(proposal);

  const freshness: FrontierUncertainty =
    input.snapshotAgeSeconds > FRONTIER_MAX_SNAPSHOT_AGE_SECONDS ? "stale" : "known";
  if (freshness === "stale") {
    return {
      snapshotVersion,
      snapshotAgeSeconds: input.snapshotAgeSeconds,
      freshness,
      options: [],
      rejected: input.proposals.map((proposal) => ({
        id: proposal.id,
        reasons: ["stale_snapshot"],
      })),
      writesPerformed: false,
      simulationOnly: true,
    };
  }

  const rejected: FrontierRejected[] = [];
  const feasible: FrontierProposal[] = [];
  for (const proposal of input.proposals) {
    const reasons = reasonsFor(proposal, input.busy);
    if (reasons.length) rejected.push({ id: proposal.id, reasons });
    else feasible.push(proposal);
  }
  const frontier = feasible
    .filter(
      (candidate) =>
        !feasible.some((other) => other.id !== candidate.id && dominates(other, candidate)),
    )
    .sort(
      (left, right) =>
        left.durationMinutes - right.durationMinutes ||
        left.riskScore - right.riskScore ||
        left.id.localeCompare(right.id),
    )
    .slice(0, maxOptions)
    .map((proposal) => toOption(proposal, snapshotVersion));
  return {
    snapshotVersion,
    snapshotAgeSeconds: input.snapshotAgeSeconds,
    freshness,
    options: frontier,
    rejected,
    writesPerformed: false,
    simulationOnly: true,
  };
}
