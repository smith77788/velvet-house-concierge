# Gate 3 migration, rollout and rollback plan

This is a no-production-change plan. It deliberately starts with read-only
shadowing and requires a separate Gate 4 approval for every write path.

## Phase 0 — contract fixtures

- Add pure contract tests and synthetic fixtures outside production imports.
- Freeze response schemas, forbidden fields, error codes and policy versions.
- Add a check that each proposed projection is parity-equivalent across the
  three surfaces.
- Exit only when all negative cases are deterministic.

## Phase 1 — shadow read model

- Compute S1–S4 decisions beside existing flows with a feature flag defaulting
  off for user-visible behavior.
- Emit privacy-safe comparison metrics: blocker-code differences, stale
  snapshot rate, simulated option count, disclosure denials and action parity.
- Do not persist raw claims or capabilities until retention and deletion owners
  sign off.
- Any disagreement is observable but cannot block or alter an existing live
  action in this phase.

## Phase 2 — manager-only review

- Expose contradiction and kernel explanations to a least-privilege internal
  role only.
- S2 remains simulation-only. S3 remains test issuers and synthetic claims.
- Require manager acknowledgement for each policy mismatch; no automatic merge,
  confirmation or payment.

## Phase 3 — narrow write enablement

Enable one vertical slice at a time behind independent flags:

1. S1 append-only claim/review records.
2. S4 action derivation and one safe non-payment action.
3. S2 simulation endpoint with freshness limits.
4. S3 disclosure for one reviewed claim code and one audience.

Existing Request Room, payment and availability owners remain authoritative until
the new slice has passed its migration evidence. No broad backfill is allowed;
use lazy, versioned summaries and preserve legacy null behavior.

## Compatibility rules

- New fields are additive and nullable; old clients retain their current
  response shape until a versioned contract is adopted.
- Unknown enum values fail closed in the kernel but do not crash legacy readers.
- Dual-read comparison must not include raw sensitive values in logs.
- No schema migration is justified by this design alone. If persistence is
  required, provide an additive migration, rollback SQL, retention owner and a
  backup/restore rehearsal before Gate 4.

## Rollback triggers

Immediately disable the relevant flag on any of:

- unsafe action shown as available;
- cross-surface action mismatch;
- disclosure after revocation or outside purpose/audience;
- duplicate mutation after retry;
- measurable latency/error budget breach;
- raw source or forbidden identifier in a client/log payload;
- unresolved data-integrity or consent incident.

Rollback is a flag change plus read-only drain. It must not delete append-only
audit records or attempt a destructive data rewrite. Pending actions are marked
for manual review; payment/refund recovery follows the existing payment owner.

## Budgets and observability to pre-register

- Kernel decision p95: 100 ms excluding network and external providers.
- S2 simulation p95: 500 ms with a bounded horizon and max option count.
- New error rate: no more than 0.5% above the matched baseline during shadowing.
- Cross-surface parity: 100% for action code, blocker codes and case version in
  the contract suite; any production mismatch is a release blocker.
- Revocation authorization latency: measured and owned before S3 rollout.

Required dashboards: decision latency, stale conflicts, open contradictions,
denial reasons, action retries/replays, projection parity, forbidden-field
scan results and rollback flag state. Metrics must be aggregate and privacy
safe.

## Recovery evidence required before Gate 4

1. Backup/restore rehearsal for any new durable records.
2. Concurrent stale-confirm test.
3. Revocation propagation test.
4. Crash-after-side-effect idempotency test.
5. Role matrix and operator-override red-team test.
6. Runbook with named owner and a reversible flag for every slice.
