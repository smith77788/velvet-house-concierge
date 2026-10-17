# S5 results

Commands:

```text
node experiments/s5-promise-quality/prototype.test.mjs
node experiments/s5-promise-quality/run.mjs
```

Observed result:

```json
{
  "fixture": "80 synthetic receipts; 40 train; 40 holdout",
  "baseline": {
    "bufferMinutes": 30,
    "holdoutViolationRate": 0.45,
    "confidenceInterval95": { "low": 0.307050752809447, "high": 0.6017117011155924 }
  },
  "treatment": {
    "candidateBuffers": { "dubai-short": 45, "abu-long": 20 },
    "holdoutViolationRate": 0,
    "confidenceInterval95": { "low": 0, "high": 0.08762453925039232 },
    "confidenceDifferenceUpperBound": -0.21942621355905467,
    "automaticMutations": 0,
    "shadowOnly": true
  },
  "drift": {
    "dubai-short": {
      "trainCount": 20,
      "holdoutCount": 20,
      "absoluteMeanDelta": 7.599999999999998,
      "withinThreshold": true
    },
    "abu-long": {
      "trainCount": 20,
      "holdoutCount": 20,
      "absoluteMeanDelta": 2.6500000000000004,
      "withinThreshold": true
    },
    "maxAbsoluteMeanDelta": 12,
    "passed": true
  },
  "fairnessSafety": {
    "dubai-short": { "baselineRate": 0.9, "treatmentRate": 0, "regression": false },
    "abu-long": { "baselineRate": 0, "treatmentRate": 0, "regression": false },
    "passed": true
  },
  "thresholds": {
    "maxHoldoutViolationRate": 0.45,
    "maxConfidenceDifferenceUpperBound": 0,
    "maxAbsoluteMeanDelta": 12,
    "noGroupRegression": true,
    "automaticMutations": 0,
    "shadowOnly": true
  }
}
```

The repeat prototype assertions passed: 10. Treatment met the fixed synthetic
thresholds: lower holdout violation rate, non-positive confidence-difference
upper bound, no group regression, acceptable train/holdout mean drift, zero
automatic mutations and shadow-only execution. The result remains synthetic and
cannot be extrapolated to production without a pre-registered observational
experiment.
