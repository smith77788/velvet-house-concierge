# Genesis V2 — Gate 2 experiments

These experiments are isolated from the application. They use deterministic,
synthetic fixtures only; no production database, Telegram data, customer data or
profile data is read. Each folder contains:

- `README.md`: hypothesis, baseline, threshold and safety boundary fixed before
  execution;
- `prototype.mjs`: the smallest mechanism under test;
- `prototype.test.mjs`: executable assertions, including negative cases;
- `run.mjs`: reproducible baseline/treatment measurement;
- `results.md`: captured output after execution;
- `decision.md`: continue/revise/reject decision.

Run all experiments from the repository root:

```text
node experiments/s1-contradiction-ledger/prototype.test.mjs
node experiments/s1-contradiction-ledger/run.mjs
node experiments/s2-counterfactual-frontier/prototype.test.mjs
node experiments/s2-counterfactual-frontier/run.mjs
node experiments/s3-minimal-disclosure/prototype.test.mjs
node experiments/s3-minimal-disclosure/run.mjs
node experiments/s4-work-kernel/prototype.test.mjs
node experiments/s4-work-kernel/run.mjs
node experiments/s5-promise-quality/prototype.test.mjs
node experiments/s5-promise-quality/run.mjs
```

Gate 2 results do not authorize integration. They only determine whether a
concept may proceed to Gate 3 design.
