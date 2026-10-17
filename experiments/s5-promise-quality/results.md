# S5 results

Commands:

```text
node experiments/s5-promise-quality/prototype.test.mjs
node experiments/s5-promise-quality/run.mjs
```

Observed result:

```json
{
  "fixture": "24 synthetic receipts; 12 train; 12 holdout",
  "baseline": { "bufferMinutes": 30, "holdoutViolationRate": 0.3333333333333333 },
  "treatment": { "candidateBuffers": { "dubai-short": 45, "abu-long": 16 }, "holdoutViolationRate": 0.5, "automaticMutations": 0, "shadowOnly": true },
  "thresholds": { "maxHoldoutViolationRate": 0.3333333333333333, "automaticMutations": 0, "shadowOnly": true }
}
```

The prototype assertions passed: 5. The improvement is synthetic and cannot be
extrapolated to production without a pre-registered observational experiment.
