# Genesis V2 — Gate 3 architecture package

Status: design only. This package covers S1–S4 after Gate 2. It does not change
production code, database schema, UI, package manifests or runtime behavior.

## Scope

The four concepts are joined by one case-scoped, append-only evidence boundary:

1. **S1 Contradiction Resolution Ledger** records conflicting claims without
   silently replacing one source with another.
2. **S2 Counterfactual Alternatives Frontier** simulates feasible alternatives
   from a versioned read snapshot and never reserves a resource.
3. **S3 Minimal Disclosure Exchange** issues purpose- and audience-bound
   capabilities that reveal only a verified claim code, not source material.
4. **S4 State-Derived Work Kernel** derives safe next actions from the same
   case state for Mini App, manager panel and bot projections.

S5 Promise Quality remains `revise`. It is deliberately excluded from live
   policy, domain events and this design's rollout path.

## Current-system anchors

The design is intended to wrap existing contracts rather than replace them:

- `src/server/case-truth.ts` remains the current blocker/read-model boundary.
- `src/server/availability-integrity.ts` remains the source of truth for holds,
  confirmation idempotency and resource conflicts.
- Existing service-contract, concierge-brief, payment and privacy modules remain
  owners of their current fields and transitions.
- The Gate 3 layer must not import or mutate UI routes directly; projections are
  adapters around domain read models.

## Non-negotiable invariants

- A contradiction never auto-merges, deletes or overwrites a claim.
- A simulated alternative never creates a hold, quote, payment or booking.
- A disclosure capability is invalid outside its audience, purpose or expiry,
  and revocation wins over an otherwise valid token.
- No action is shown as executable when a required blocker or permission is
  present. All three client surfaces receive the same action code and version.
- Every mutation is idempotent, auditable and safe to retry.
- Projections contain the minimum data needed for their role; source documents
  and raw personal data stay out of client payloads.

## Gate 3 exit criteria

Gate 3 is complete only when an implementation plan can answer, with tests or
operational evidence, how it handles: stale snapshots, concurrent changes,
revoked disclosure, duplicate retries, partial service failure, manager
override, audit retention and rollback. This document is not that evidence.

See:

- [ADR-001](./ADR-001-unified-research-architecture.md)
- [State model](./state-model.md)
- [API contracts](./api-contracts.md)
- [Threat model](./threat-model.md)
- [Migration and rollback](./migration-rollback.md)
