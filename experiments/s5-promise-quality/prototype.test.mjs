import assert from "node:assert/strict";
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
assert.equal(policy["dubai-short"].status, "candidate");
assert.equal(policy["abu-long"].sampleCount, 20);
assert.equal(policy["dubai-short"].bufferMinutes, 45);
assert.equal(
  violationRate([{ group: "dubai-short", delayMinutes: 40 }], { "dubai-short": baselineBuffer() }),
  1,
);
assert.equal(
  violationRate([{ group: "dubai-short", delayMinutes: 40 }], {
    "dubai-short": policy["dubai-short"].bufferMinutes,
  }),
  0,
);
assert.equal(trainShadowPolicy([{ group: "new", delayMinutes: 10 }]).new.status, "unknown");
const baselineBuffers = { "dubai-short": baselineBuffer(), "abu-long": baselineBuffer() };
const treatmentBuffers = {
  "dubai-short": policy["dubai-short"].bufferMinutes,
  "abu-long": policy["abu-long"].bufferMinutes,
};
const baselineGroups = groupViolationRates(holdout, baselineBuffers);
const treatmentGroups = groupViolationRates(holdout, treatmentBuffers);
assert.equal(treatmentGroups["dubai-short"].rate <= baselineGroups["dubai-short"].rate, true);
assert.equal(treatmentGroups["abu-long"].rate <= baselineGroups["abu-long"].rate, true);
assert.equal(meanDrift(train, holdout).passed, true);
assert.equal(wilsonInterval(0, holdout.length).low, 0);
assert.equal(wilsonInterval(0, holdout.length).high > 0, true);
console.log("s5 repeat prototype tests: 10 passed");
