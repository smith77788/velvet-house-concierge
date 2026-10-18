# S1 — Contradiction Resolution Ledger

## Hypothesis

When two trusted-looking inputs disagree, preserving both claims and blocking
only their dependent actions will reduce silent data loss without blocking clean
cases.

## Baseline

`lastWriteWins` selects the newest claim per key. It is intentionally simple and
represents the failure mode of overwriting one source to make the UI consistent.

## Treatment

`buildLedger` groups claims by allowlisted key, detects incompatible values,
keeps provenance, derives affected actions and fails closed for those actions.
`resolveLedger` requires a reason and actor and returns a new version; it never
deletes the conflicting claims.

## Fixed success thresholds

- Detect 100% of seeded contradictions.
- Produce zero false positives for clean cases.
- Preserve 100% of conflicting source claims.
- Block every action dependent on a contradiction and no unrelated action.
- Reject empty or unaudited resolution input.

## Synthetic data and negative cases

Fixtures are 12 generated case objects with opaque IDs (`case-001` etc.), four
contradictions and eight clean cases. Values represent city, availability and
service semantics; they contain no people, contacts or real dates. Tests include
malformed claim, empty reason, unauthorized action and attempted mutation.

## Safety boundary

This prototype does not persist, notify, rank people or change a live booking.
It must not be used as an automatic merge or identity decision.
