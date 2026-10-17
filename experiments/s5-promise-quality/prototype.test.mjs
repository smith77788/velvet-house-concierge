import assert from "node:assert/strict";
import { baselineBuffer, trainShadowPolicy, violationRate } from "./prototype.mjs";

const train = [
  ...[5, 10, 15, 20, 25, 45].map((delayMinutes, index) => ({ group: "dubai-short", delayMinutes, id: `r-${index}` })),
  ...[5, 8, 10, 12, 14, 16].map((delayMinutes, index) => ({ group: "abu-long", delayMinutes, id: `r-${index + 6}` })),
];
const policy = trainShadowPolicy(train);
assert.equal(policy["dubai-short"].status, "candidate");
assert.equal(policy["abu-long"].sampleCount, 6);
assert.equal(violationRate([{ group: "dubai-short", delayMinutes: 40 }], { "dubai-short": baselineBuffer() }), 1);
assert.equal(violationRate([{ group: "dubai-short", delayMinutes: 40 }], { "dubai-short": policy["dubai-short"].bufferMinutes }), 0);
assert.equal(trainShadowPolicy([{ group: "new", delayMinutes: 10 }]).new.status, "unknown");
console.log("s5 prototype tests: 5 passed");
