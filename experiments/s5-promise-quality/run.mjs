import { holdout, train } from "./fixture.mjs";
import {
  baselineBuffer,
  groupViolationRates,
  meanDrift,
  trainShadowPolicy,
  violationRate,
  wilsonInterval,
} from "./prototype.mjs";

const policy = trainShadowPolicy(train);
const candidateBuffers = Object.fromEntries(
  Object.entries(policy).map(([group, value]) => [
    group,
    value.status === "candidate" ? value.bufferMinutes : baselineBuffer(),
  ]),
);
const baselineBuffers = Object.fromEntries(
  [...new Set(holdout.map((item) => item.group))].map((group) => [group, baselineBuffer()]),
);
const baselineRate = violationRate(holdout, baselineBuffers);
const candidateRate = violationRate(holdout, candidateBuffers);
const baselineViolations = Math.round(baselineRate * holdout.length);
const treatmentViolations = Math.round(candidateRate * holdout.length);
const baselineInterval = wilsonInterval(baselineViolations, holdout.length);
const treatmentInterval = wilsonInterval(treatmentViolations, holdout.length);
const groupBaseline = groupViolationRates(holdout, baselineBuffers);
const groupTreatment = groupViolationRates(holdout, candidateBuffers);
const fairnessSafety = Object.fromEntries(
  Object.keys(groupBaseline).map((group) => [
    group,
    {
      baselineRate: groupBaseline[group].rate,
      treatmentRate: groupTreatment[group].rate,
      regression: groupTreatment[group].rate > groupBaseline[group].rate,
    },
  ]),
);
const drift = meanDrift(train, holdout);
console.log(
  JSON.stringify(
    {
      fixture: `${train.length + holdout.length} synthetic receipts; ${train.length} train; ${holdout.length} holdout`,
      baseline: {
        bufferMinutes: baselineBuffer(),
        holdoutViolationRate: baselineRate,
        confidenceInterval95: baselineInterval,
      },
      treatment: {
        candidateBuffers,
        holdoutViolationRate: candidateRate,
        confidenceInterval95: treatmentInterval,
        confidenceDifferenceUpperBound: treatmentInterval.high - baselineInterval.low,
        automaticMutations: 0,
        shadowOnly: true,
      },
      drift,
      fairnessSafety: {
        groups: fairnessSafety,
        passed: Object.values(fairnessSafety).every((item) => !item.regression),
      },
      thresholds: {
        maxHoldoutViolationRate: baselineRate,
        maxConfidenceDifferenceUpperBound: 0,
        maxAbsoluteMeanDelta: 12,
        noGroupRegression: true,
        automaticMutations: 0,
        shadowOnly: true,
      },
    },
    null,
    2,
  ),
);
