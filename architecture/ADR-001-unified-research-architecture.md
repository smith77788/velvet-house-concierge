# ADR-001: unified case-scoped safety architecture for S1–S4

## Status

Proposed for Gate 3 design. No implementation approval is implied.

## Context

The four passing experiments solve different failure modes around one
concierge case: inconsistent facts, unsafe alternatives, over-disclosure and
actions that are presented before their prerequisites are true. Implementing
them as unrelated features would recreate the current parity and audit risks.

The existing product already has durable Request Room/payment/availability
contracts. The new layer therefore needs to be additive, storage-agnostic at
the domain boundary and capable of running read-only before any write path is
enabled.

## Decision

Use a **case-scoped safety kernel** with four explicit adapters:

```text
source claims ──> contradiction ledger ──┐
availability snapshot ─> frontier simulator ─┼─> versioned case read model
verified claim issuer ─> disclosure authorizer ─┘             │
                                                             v
                                                  state-derived work kernel
                                                     /       |       \
                                                Mini App  Manager    Bot
```

The kernel is a pure decision boundary. It accepts a versioned, redacted case
snapshot and returns `state`, `blockers`, `actions`, `proof`, and `policyVersion`.
It does not send messages, reserve resources, issue invoices or mutate a
profile. Side-effecting adapters execute only after validating the returned
action token against the same case version and actor permissions.

## Ownership and disjoint write scopes for Gate 4

The first implementation slices must not edit the same files:

| Slice | Owns | Must not edit |
| --- | --- | --- |
| S1 ledger | new ledger domain module, its tests and audit serializer | Request Room core, parser, UI, schema migrations |
| S2 frontier | new read-only simulator and tests | availability reservation writes, payment, booking UI |
| S3 disclosure | new capability issuer/authorizer and tests | document storage, identity verification, profile UI |
| S4 kernel | new pure state/action module and projection contract tests | side-effect handlers, parser, payment core |
| integration | one coordinator only after all slices pass | slice internals without owner review |

No slice may change `package.json`, lockfiles or migrations without a separate
architecture review demonstrating why an existing contract cannot be reused.

## Alternatives rejected

- **One mutable `truth` JSON blob:** loses provenance and makes concurrent
  review/audit ambiguous.
- **Event sourcing for the whole application:** exceeds the proven need and
  would enlarge migration and recovery risk.
- **Client-side permission decisions:** allows stale or tampered actions.
- **Live “best alternative” booking:** conflates simulation with reservation and
  failed the S2 safety boundary.
- **Boolean `verified: true`:** cannot express audience, purpose, expiry or
  revocation and was the unsafe S3 baseline.

## Consequences

Positive: one explainable decision surface, parity across channels, explicit
fail-closed behavior and incremental rollout. Negative: every action needs a
case version, audit identity and retry key; stale-read handling becomes a
first-class UX state; operational teams must resolve contradictions rather than
relying on silent last-write-wins behavior.

## Open decisions before Gate 4

1. Which existing Request Room aggregate is the authoritative `caseId`?
2. Which roles may resolve each claim key, and what is the escalation path?
3. Retention periods for audit envelopes and revoked capabilities.
4. Maximum acceptable snapshot age for S2 by resource class.
5. Whether an action token is opaque server state or a signed short-lived token.
6. Legal review of the exact S3 claim vocabulary and issuer trust model.
