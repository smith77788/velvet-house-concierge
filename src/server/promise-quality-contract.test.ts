import { describe, expect, it } from "vitest";
import {
  evaluatePromiseQualityShadow,
  normalizePromiseReceipt,
  PromiseQualityContractError,
  type PromiseReceiptInput,
} from "./promise-quality-contract";

const receipt = (overrides: Partial<PromiseReceiptInput> = {}): PromiseReceiptInput => ({
  receiptId: "receipt-1",
  groupKey: "opaque-group-a",
  promiseVersion: "promise-v1",
  promisedBufferMinutes: 30,
  observedDelayMinutes: 10,
  observedAt: "2026-10-17T10:00:00.000Z",
  split: "train",
  ...overrides,
});

function dataset(): PromiseReceiptInput[] {
  return [
    ...[5, 10, 15, 20, 25].map((delay, index) =>
      receipt({ receiptId: `train-a-${index}`, observedDelayMinutes: delay }),
    ),
    ...[5, 10, 15, 20, 25].map((delay, index) =>
      receipt({
        receiptId: `train-b-${index}`,
        groupKey: "opaque-group-b",
        observedDelayMinutes: delay,
      }),
    ),
    ...[35, 40, 45, 20, 15].map((delay, index) =>
      receipt({ receiptId: `holdout-a-${index}`, observedDelayMinutes: delay, split: "holdout" }),
    ),
    ...[5, 10, 15, 20, 25].map((delay, index) =>
      receipt({
        receiptId: `holdout-b-${index}`,
        groupKey: "opaque-group-b",
        observedDelayMinutes: delay,
        split: "holdout",
      }),
    ),
  ];
}

describe("promise quality measurement contract", () => {
  it("normalizes receipts and derives outcome without storing identity fields", () => {
    const normalized = normalizePromiseReceipt(receipt({ observedDelayMinutes: 40 }));
    expect(normalized).toMatchObject({
      outcome: "violated",
      receiptDigest: expect.stringContaining("sha256:"),
    });
    expect(Object.isFrozen(normalized)).toBe(true);
    expect(JSON.stringify(normalized)).not.toMatch(/user|profile|city|payment|message/i);
  });

  it("keeps censored observations out of the violation denominator", () => {
    const normalized = normalizePromiseReceipt(receipt({ observedDelayMinutes: null }));
    expect(normalized.outcome).toBe("censored");
    const report = evaluatePromiseQualityShadow([
      ...dataset(),
      receipt({ receiptId: "holdout-censored", observedDelayMinutes: null, split: "holdout" }),
    ]);
    expect(report.candidateOverall.sampleCount).toBe(10);
  });

  it("produces a shadow-only report with candidate and baseline intervals", () => {
    const report = evaluatePromiseQualityShadow(dataset());
    expect(report).toMatchObject({
      measurementVersion: "promise-measurement-1",
      decision: "shadow_candidate",
      shadowOnly: true,
      automaticMutations: 0,
      livePolicyApproval: "not_requested",
      safeToRollout: false,
    });
    expect(report.groups).toHaveLength(2);
    expect(report.policy).toMatchObject({ percentile: 0.9, minTrainingSamples: 5 });
    expect(report.baselineOverall.confidenceLevel).toBe(0.95);
    expect(report.groups.every((group) => group.baseline.upper >= group.baseline.lower)).toBe(true);
  });

  it("marks insufficient groups unknown instead of manufacturing a candidate", () => {
    const report = evaluatePromiseQualityShadow([
      ...dataset(),
      receipt({ receiptId: "small-train", groupKey: "opaque:new-group" }),
      receipt({ receiptId: "small-holdout", groupKey: "opaque:new-group", split: "holdout" }),
    ]);
    const group = report.groups.find((item) => item.groupKey === "opaque:new-group");
    expect(group).toMatchObject({ status: "unknown", candidateBufferMinutes: null });
    expect(group?.reasons).toEqual(
      expect.arrayContaining(["training_sample_below_minimum", "holdout_sample_below_minimum"]),
    );
  });

  it("rejects a candidate when its holdout confidence bound regresses", () => {
    const report = evaluatePromiseQualityShadow(
      dataset().map((item) =>
        item.receiptId === "holdout-a-0"
          ? { ...item, observedDelayMinutes: 20 }
          : item.receiptId === "holdout-a-1"
            ? { ...item, observedDelayMinutes: 25 }
            : item.receiptId === "holdout-a-2"
              ? { ...item, observedDelayMinutes: 28 }
              : item.receiptId === "holdout-a-3"
                ? { ...item, observedDelayMinutes: 29 }
                : item.receiptId === "holdout-a-4"
                  ? { ...item, observedDelayMinutes: 30 }
                  : item,
      ),
      {
        baselineBufferMinutes: 30,
        minTrainingSamples: 5,
        minHoldoutSamples: 5,
        percentile: 0.9,
        maxAllowedRegression: 0,
        maxGroupShareDrift: 0.25,
      },
    );
    const group = report.groups.find((item) => item.groupKey === "opaque-group-a");
    expect(group?.status).toBe("rejected");
    expect(group?.reasons).toContain("holdout_regression");
  });

  it("uses each group's candidate buffer for the overall treatment metric", () => {
    const report = evaluatePromiseQualityShadow(
      dataset().map((item) =>
        item.groupKey === "opaque-group-a" && item.split === "train"
          ? { ...item, observedDelayMinutes: 30 }
          : item.groupKey === "opaque-group-a" && item.split === "holdout"
            ? { ...item, observedDelayMinutes: 28 }
            : item,
      ),
    );
    expect(report.candidateOverall.violations).toBe(0);
    expect(report.candidateOverall.sampleCount).toBe(10);
  });

  it("flags train/holdout group-share drift for human review", () => {
    const report = evaluatePromiseQualityShadow([
      ...dataset(),
      ...Array.from({ length: 10 }, (_, index) =>
        receipt({
          receiptId: `holdout-extra-${index}`,
          groupKey: "opaque:new-group",
          split: "holdout",
        }),
      ),
    ]);
    expect(report.driftFlags).toContain("group_share_drift:opaque:new-group");
  });

  it("rejects duplicate receipts and missing splits", () => {
    expect(() => evaluatePromiseQualityShadow([receipt(), receipt()])).toThrow(
      new PromiseQualityContractError("DUPLICATE_RECEIPT"),
    );
    expect(() =>
      evaluatePromiseQualityShadow([
        receipt({ split: "train" }),
        receipt({ receiptId: "two", split: "train" }),
      ]),
    ).toThrow("SPLIT_MIXED");
    expect(() => normalizePromiseReceipt({ ...receipt(), split: "other" as never })).toThrow(
      new PromiseQualityContractError("SPLIT_INVALID"),
    );
  });

  it("rejects raw group labels that could carry identity or location data", () => {
    expect(() => normalizePromiseReceipt(receipt({ groupKey: "Dubai women" }))).toThrow(
      new PromiseQualityContractError("GROUP_KEY_INVALID"),
    );
    expect(() => normalizePromiseReceipt(receipt({ groupKey: "opaque:group\n-a" }))).toThrow(
      new PromiseQualityContractError("GROUP_KEY_INVALID"),
    );
    expect(normalizePromiseReceipt(receipt({ groupKey: "opaque:group-a" })).groupKey).toBe(
      "opaque:group-a",
    );
  });
});
