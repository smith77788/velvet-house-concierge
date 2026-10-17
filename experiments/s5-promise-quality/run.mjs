import { baselineBuffer, trainShadowPolicy, violationRate } from "./prototype.mjs";

const train = [
  ...[5, 10, 15, 20, 25, 45].map((delayMinutes, index) => ({ group: "dubai-short", delayMinutes, id: `train-${index}` })),
  ...[5, 8, 10, 12, 14, 16].map((delayMinutes, index) => ({ group: "abu-long", delayMinutes, id: `train-${index + 6}` })),
];
const holdout = [
  ...[35, 40, 42, 45, 20, 15].map((delayMinutes, index) => ({ group: "dubai-short", delayMinutes, id: `holdout-${index}` })),
  ...[20, 22, 24, 26, 28, 18].map((delayMinutes, index) => ({ group: "abu-long", delayMinutes, id: `holdout-${index + 6}` })),
];
const policy = trainShadowPolicy(train);
const candidateBuffers = Object.fromEntries(Object.entries(policy).map(([group, value]) => [group, value.status === "candidate" ? value.bufferMinutes : baselineBuffer()]));
const baselineRate = violationRate(holdout, Object.fromEntries([...new Set(holdout.map((item) => item.group))].map((group) => [group, baselineBuffer()])));
const candidateRate = violationRate(holdout, candidateBuffers);
console.log(JSON.stringify({ fixture: "24 synthetic receipts; 12 train; 12 holdout", baseline: { bufferMinutes: 30, holdoutViolationRate: baselineRate }, treatment: { candidateBuffers, holdoutViolationRate: candidateRate, automaticMutations: 0, shadowOnly: true }, thresholds: { maxHoldoutViolationRate: baselineRate, automaticMutations: 0, shadowOnly: true } }, null, 2));
