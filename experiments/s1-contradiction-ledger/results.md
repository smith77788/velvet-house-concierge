# S1 results

Command:

```text
node experiments/s1-contradiction-ledger/prototype.test.mjs
node experiments/s1-contradiction-ledger/run.mjs
```

Observed output from the deterministic fixture:

```json
{
  "fixture": "12 synthetic cases; 4 contradictions; 8 clean",
  "baseline": { "silentConflicts": 4, "preservedConflictingClaims": 0 },
  "treatment": { "detected": 4, "cleanFalsePositives": 0, "preservedClaims": 12, "blockedActions": 4 },
  "thresholds": { "detected": 4, "cleanFalsePositives": 0, "preservedClaims": 12, "blockedActions": 4 }
}
```

The prototype assertions passed: 5. No production data or side effect was used.
