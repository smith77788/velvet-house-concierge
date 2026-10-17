import crypto from "node:crypto";

/**
 * S5 measurement contract.
 *
 * This module is deliberately shadow-only. It turns redacted promise receipts
 * into a frozen baseline/treatment report, but it cannot approve, publish or
 * mutate a live policy. A receipt contains no user, profile, city, payment or
 * message data.
 */

export const PROMISE_MEASUREMENT_VERSION = "promise-measurement-1";
export const DEFAULT_MIN_TRAINING_SAMPLES = 5;
export const DEFAULT_MIN_HOLDOUT_SAMPLES = 5;
export const DEFAULT_BASELINE_BUFFER_MINUTES = 30;
export const MAX_BUFFER_MINUTES = 24 * 60;
export const MAX_GROUP_KEY_LENGTH = 80;
export const CONFIDENCE_LEVEL = 0.95;

export type PromiseReceiptInput = {
  receiptId: string;
  groupKey: string;
  promiseVersion: string;
  promisedBufferMinutes: number;
  observedDelayMinutes: number | null;
  observedAt: string;
  split: "train" | "holdout";
};

export type PromiseReceipt = Readonly<
  Omit<PromiseReceiptInput, "observedDelayMinutes"> & {
    observedDelayMinutes: number | null;
    outcome: "fulfilled" | "violated" | "censored";
    receiptDigest: string;
  }
>;

export type PromiseQualityPolicy = {
  baselineBufferMinutes: number;
  minTrainingSamples: number;
  minHoldoutSamples: number;
  percentile: number;
  maxAllowedRegression: number;
  maxGroupShareDrift: number;
};

export type ConfidenceInterval = {
  confidenceLevel: typeof CONFIDENCE_LEVEL;
  rate: number;
  lower: number;
  upper: number;
  sampleCount: number;
  violations: number;
};

export type ShadowGroupReport = {
  groupKey: string;
  trainingSampleCount: number;
  holdoutSampleCount: number;
  candidateBufferMinutes: number | null;
  baseline: ConfidenceInterval;
  candidate: ConfidenceInterval;
  status: "candidate" | "unknown" | "rejected";
  reasons: readonly string[];
};

export type PromiseQualityReport = {
  measurementVersion: string;
  policy: PromiseQualityPolicy;
  decision: "shadow_candidate" | "revise";
  baselineBufferMinutes: number;
  groups: readonly ShadowGroupReport[];
  baselineOverall: ConfidenceInterval;
  candidateOverall: ConfidenceInterval;
  driftFlags: readonly string[];
  shadowOnly: true;
  automaticMutations: 0;
  livePolicyApproval: "not_requested";
  safeToRollout: false;
};

export class PromiseQualityContractError extends Error {
  constructor(
    public readonly code:
      | "RECEIPT_ID_REQUIRED"
      | "GROUP_KEY_INVALID"
      | "PROMISE_VERSION_INVALID"
      | "BUFFER_INVALID"
      | "DELAY_INVALID"
      | "OBSERVED_AT_INVALID"
      | "DUPLICATE_RECEIPT"
      | "EMPTY_DATASET"
      | "POLICY_INVALID"
      | "SPLIT_MIXED"
      | "SPLIT_INVALID",
  ) {
    super(code);
    this.name = "PromiseQualityContractError";
  }
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function required(value: string, code: "RECEIPT_ID_REQUIRED" | "PROMISE_VERSION_INVALID"): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > 160 || /[\r\n]/u.test(normalized)) {
    throw new PromiseQualityContractError(code);
  }
  return normalized;
}

function groupKey(value: string): string {
  const normalized = value.trim();
  if (
    !normalized ||
    normalized.length > MAX_GROUP_KEY_LENGTH ||
    !/^opaque[-:][A-Za-z0-9][A-Za-z0-9._:-]{2,78}$/u.test(normalized) ||
    /[\r\n\s]/u.test(normalized)
  ) {
    throw new PromiseQualityContractError("GROUP_KEY_INVALID");
  }
  return normalized;
}

function boundedMinutes(value: number, code: "BUFFER_INVALID" | "DELAY_INVALID"): number {
  if (!Number.isFinite(value) || value < 0 || value > MAX_BUFFER_MINUTES) {
    throw new PromiseQualityContractError(code);
  }
  return Math.round(value * 100) / 100;
}

function observedAt(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new PromiseQualityContractError("OBSERVED_AT_INVALID");
  return new Date(time).toISOString();
}

function validatePolicy(policy: PromiseQualityPolicy): PromiseQualityPolicy {
  if (
    !Number.isInteger(policy.minTrainingSamples) ||
    policy.minTrainingSamples < 1 ||
    !Number.isInteger(policy.minHoldoutSamples) ||
    policy.minHoldoutSamples < 1 ||
    !Number.isFinite(policy.percentile) ||
    policy.percentile <= 0 ||
    policy.percentile > 1 ||
    !Number.isFinite(policy.maxAllowedRegression) ||
    policy.maxAllowedRegression < 0 ||
    policy.maxAllowedRegression > 1 ||
    !Number.isFinite(policy.maxGroupShareDrift) ||
    policy.maxGroupShareDrift < 0 ||
    policy.maxGroupShareDrift > 1
  ) {
    throw new PromiseQualityContractError("POLICY_INVALID");
  }
  return {
    ...policy,
    baselineBufferMinutes: boundedMinutes(policy.baselineBufferMinutes, "BUFFER_INVALID"),
  };
}

function outcome(
  observedDelayMinutes: number | null,
  promisedBufferMinutes: number,
): PromiseReceipt["outcome"] {
  if (observedDelayMinutes === null) return "censored";
  return observedDelayMinutes > promisedBufferMinutes ? "violated" : "fulfilled";
}

export function normalizePromiseReceipt(input: PromiseReceiptInput): PromiseReceipt {
  if (input.split !== "train" && input.split !== "holdout") {
    throw new PromiseQualityContractError("SPLIT_INVALID");
  }
  const receiptId = required(input.receiptId, "RECEIPT_ID_REQUIRED");
  const normalizedGroupKey = groupKey(input.groupKey);
  const promiseVersion = required(input.promiseVersion, "PROMISE_VERSION_INVALID");
  const promisedBufferMinutes = boundedMinutes(input.promisedBufferMinutes, "BUFFER_INVALID");
  const observedDelayMinutes =
    input.observedDelayMinutes === null
      ? null
      : boundedMinutes(input.observedDelayMinutes, "DELAY_INVALID");
  const normalizedObservedAt = observedAt(input.observedAt);
  const payload = [
    receiptId,
    normalizedGroupKey,
    promiseVersion,
    promisedBufferMinutes,
    observedDelayMinutes ?? "censored",
    normalizedObservedAt,
    input.split,
  ].join("|");
  return Object.freeze({
    receiptId,
    groupKey: normalizedGroupKey,
    promiseVersion,
    promisedBufferMinutes,
    observedDelayMinutes,
    observedAt: normalizedObservedAt,
    split: input.split,
    outcome: outcome(observedDelayMinutes, promisedBufferMinutes),
    receiptDigest: `sha256:${sha256(payload)}`,
  });
}

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? 0;
}

function wilson(violations: number, sampleCount: number): ConfidenceInterval {
  if (!sampleCount) {
    return {
      confidenceLevel: CONFIDENCE_LEVEL,
      rate: 0,
      lower: 0,
      upper: 1,
      sampleCount: 0,
      violations: 0,
    };
  }
  const z = 1.96;
  const rate = violations / sampleCount;
  const denominator = 1 + (z * z) / sampleCount;
  const centre = rate + (z * z) / (2 * sampleCount);
  const margin = z * Math.sqrt((rate * (1 - rate) + (z * z) / (4 * sampleCount)) / sampleCount);
  return {
    confidenceLevel: CONFIDENCE_LEVEL,
    rate,
    lower: Math.max(0, (centre - margin) / denominator),
    upper: Math.min(1, (centre + margin) / denominator),
    sampleCount,
    violations,
  };
}

function measured(receipts: readonly PromiseReceipt[]): PromiseReceipt[] {
  return receipts.filter((receipt) => receipt.observedDelayMinutes !== null);
}

function violations(receipts: readonly PromiseReceipt[], bufferMinutes: number): number {
  return measured(receipts).filter((receipt) => receipt.observedDelayMinutes! > bufferMinutes)
    .length;
}

function interval(receipts: readonly PromiseReceipt[], bufferMinutes: number): ConfidenceInterval {
  const measuredReceipts = measured(receipts);
  return wilson(violations(measuredReceipts, bufferMinutes), measuredReceipts.length);
}

function candidateInterval(
  receipts: readonly PromiseReceipt[],
  reports: ReadonlyMap<string, ShadowGroupReport>,
  fallbackBufferMinutes: number,
): ConfidenceInterval {
  const measuredReceipts = measured(receipts);
  const violationCount = measuredReceipts.filter((receipt) => {
    const buffer = reports.get(receipt.groupKey)?.candidateBufferMinutes ?? fallbackBufferMinutes;
    return receipt.observedDelayMinutes! > buffer;
  }).length;
  return wilson(violationCount, measuredReceipts.length);
}

function shareByGroup(receipts: readonly PromiseReceipt[]): Map<string, number> {
  const total = receipts.length;
  const counts = new Map<string, number>();
  if (!total) return counts;
  for (const receipt of receipts)
    counts.set(receipt.groupKey, (counts.get(receipt.groupKey) ?? 0) + 1);
  for (const [key, count] of counts) counts.set(key, count / total);
  return counts;
}

function driftFlags(
  train: readonly PromiseReceipt[],
  holdout: readonly PromiseReceipt[],
  maxDrift: number,
): string[] {
  const trainShares = shareByGroup(train);
  const holdoutShares = shareByGroup(holdout);
  const groups = new Set([...trainShares.keys(), ...holdoutShares.keys()]);
  return [...groups]
    .sort()
    .filter(
      (group) =>
        Math.abs((trainShares.get(group) ?? 0) - (holdoutShares.get(group) ?? 0)) > maxDrift,
    )
    .map((group) => `group_share_drift:${group}`);
}

function validateDataset(receipts: readonly PromiseReceipt[]): void {
  if (!receipts.length) throw new PromiseQualityContractError("EMPTY_DATASET");
  const seen = new Set<string>();
  for (const receipt of receipts) {
    if (seen.has(receipt.receiptId)) throw new PromiseQualityContractError("DUPLICATE_RECEIPT");
    seen.add(receipt.receiptId);
  }
}

export function evaluatePromiseQualityShadow(
  inputs: readonly PromiseReceiptInput[],
  policyInput: PromiseQualityPolicy = {
    baselineBufferMinutes: DEFAULT_BASELINE_BUFFER_MINUTES,
    minTrainingSamples: DEFAULT_MIN_TRAINING_SAMPLES,
    minHoldoutSamples: DEFAULT_MIN_HOLDOUT_SAMPLES,
    percentile: 0.9,
    maxAllowedRegression: 0,
    maxGroupShareDrift: 0.25,
  },
): PromiseQualityReport {
  const policy = validatePolicy(policyInput);
  const receipts = inputs.map(normalizePromiseReceipt);
  validateDataset(receipts);
  const train = receipts.filter((receipt) => receipt.split === "train");
  const holdout = receipts.filter((receipt) => receipt.split === "holdout");
  if (!train.length || !holdout.length) throw new PromiseQualityContractError("SPLIT_MIXED");
  const groups = new Set([...train, ...holdout].map((receipt) => receipt.groupKey));
  const reports: ShadowGroupReport[] = [...groups].sort().map((key) => {
    const trainGroup = measured(train.filter((receipt) => receipt.groupKey === key));
    const holdoutGroup = measured(holdout.filter((receipt) => receipt.groupKey === key));
    const reasons: string[] = [];
    const candidateBuffer =
      trainGroup.length >= policy.minTrainingSamples
        ? percentile(
            trainGroup.map((receipt) => receipt.observedDelayMinutes!),
            policy.percentile,
          )
        : null;
    if (trainGroup.length < policy.minTrainingSamples)
      reasons.push("training_sample_below_minimum");
    if (holdoutGroup.length < policy.minHoldoutSamples)
      reasons.push("holdout_sample_below_minimum");
    const baseline = interval(holdoutGroup, policy.baselineBufferMinutes);
    const candidate = interval(holdoutGroup, candidateBuffer ?? policy.baselineBufferMinutes);
    if (candidate.upper > baseline.upper + policy.maxAllowedRegression) {
      reasons.push("holdout_regression");
    }
    return {
      groupKey: key,
      trainingSampleCount: trainGroup.length,
      holdoutSampleCount: holdoutGroup.length,
      candidateBufferMinutes: candidateBuffer,
      baseline,
      candidate,
      status: reasons.includes("holdout_regression")
        ? "rejected"
        : reasons.length
          ? "unknown"
          : "candidate",
      reasons,
    };
  });
  const baselineOverall = interval(holdout, policy.baselineBufferMinutes);
  const reportMap = new Map(reports.map((report) => [report.groupKey, report]));
  const candidateOverall = candidateInterval(holdout, reportMap, policy.baselineBufferMinutes);
  const driftFlagsValue = driftFlags(train, holdout, policy.maxGroupShareDrift);
  return {
    measurementVersion: PROMISE_MEASUREMENT_VERSION,
    policy,
    decision:
      reports.some((report) => report.status !== "candidate") || driftFlagsValue.length
        ? "revise"
        : "shadow_candidate",
    baselineBufferMinutes: policy.baselineBufferMinutes,
    groups: reports,
    baselineOverall,
    candidateOverall,
    driftFlags: driftFlagsValue,
    shadowOnly: true,
    automaticMutations: 0,
    livePolicyApproval: "not_requested",
    safeToRollout: false,
  };
}
