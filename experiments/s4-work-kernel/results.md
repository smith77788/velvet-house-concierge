# S4 results

Commands:

```text
node experiments/s4-work-kernel/prototype.test.mjs
node experiments/s4-work-kernel/run.mjs
```

Observed result:

```json
{
  "fixture": "4 synthetic case states",
  "baseline": { "unsafeReadyActions": 2 },
  "treatment": { "blockedUnsafe": 2, "parity": true, "deterministic": true },
  "thresholds": { "unsafeReadyActions": 0, "parity": true, "deterministic": true }
}
```

The prototype assertions passed: 5. This does not prove operational SLA
improvement; it proves only action decision consistency on bounded fixtures.
