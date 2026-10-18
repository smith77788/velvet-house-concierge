# S5 prerequisite — Promise Quality Measurement Contract

`src/server/promise-quality-contract.ts` defines the measurement boundary for
Closed-Loop Promise Quality. It is not a live policy engine and does not modify
analytics, messages, availability, quotes or customer-facing promises.

## What is measured

Each receipt is an opaque, immutable observation containing only:

- receipt ID and promise version;
- an opaque group key;
- promised buffer and observed delay in minutes;
- observation timestamp and frozen train/holdout split.

Unknown/censored observations are kept in the receipt ledger but excluded from
the violation denominator. No user, profile, city-person link, payment or raw
message is accepted by this contract.

## Shadow evaluator

The evaluator computes a fixed-baseline interval and a group candidate from a
training percentile, then evaluates both on the holdout split. It also reports
group-share drift and returns deterministic reasons for `candidate`, `unknown`
or `rejected` groups.

All intervals use a fixed 95% Wilson confidence interval. The report includes
the exact thresholds and measurement version used to produce it, plus a
`shadow_candidate`/`revise` decision. This is evidence for review, not a causal
claim or an automatic rollout recommendation.

The result is permanently marked:

- `shadowOnly: true`;
- `automaticMutations: 0`;
- `livePolicyApproval: not_requested`;
- `safeToRollout: false`.

Confidence intervals, minimum sample sizes, holdout regression and drift flags
are measurement evidence for human review, not an automatic rollout decision.

## Required next gate

Before any production use, the owner must approve a larger frozen baseline,
pre-register the policy version and split, review fairness/safety drift, and
provide an explicit human approval plus rollback plan. This module intentionally
does not provide an adapter that can mutate a live rule.
