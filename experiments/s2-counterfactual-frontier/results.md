# S2 results

Commands:

```text
node experiments/s2-counterfactual-frontier/prototype.test.mjs
node experiments/s2-counterfactual-frontier/run.mjs
```

Observed deterministic result:

```json
{
  "fixture": "3 synthetic routes; 1 buffer conflict; 2 feasible options",
  "baseline": { "returned": "option-unsafe-buffer", "conflictEscapes": 1 },
  "treatment": { "frontier": ["option-fast", "option-low-risk"], "conflictEscapes": 0, "writes": 0, "options": 2 },
  "thresholds": { "conflictEscapes": 0, "minOptions": 2, "writes": 0 }
}
```

The prototype assertions passed: 4. This does not prove live availability
accuracy; it proves only the bounded simulator's negative behavior on synthetic
inputs.
