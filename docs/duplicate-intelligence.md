# Duplicate Intelligence

Duplicate Intelligence is a conservative review layer for possible duplicate
profiles. It is intentionally independent of intake, listings, schema and UI:
callers provide two already parsed records and, when available, existing photo
fingerprints.

## What it does

- Normalizes names, free text, cities and list fields deterministically.
- Creates a content-only SHA-256 fingerprint. Source IDs, provenance and photo
  bytes are excluded, so formatting changes do not hide an equivalent record.
- Compares photo fingerprints with a bit-level Hamming distance. Malformed or
  incompatible fingerprints produce no photo evidence rather than a guess.
- Produces a bounded score, a review threshold, explicit reasons and a diff for
  every compared field.
- Records a human decision as `merge`, `keep` or `reject` with an idempotency
  key and an audit-safe payload.

## Safety boundary

`assessDuplicate` is a prioritization signal, not an identity decision. A
`review` recommendation only means that a manager should inspect the pair.
`recordDuplicateDecision` requires a non-empty actor, an idempotency key and
explicit `confirmedByHuman: true`.

There is no merge implementation in this module. Even a human `merge` decision
returns `autoMerged: false` and `execution: "not_executed"`; a separate,
explicitly authorized workflow would have to perform and verify any merge.
This is fail-closed by design.

The persisted payload contains IDs, scores, normalized field similarities and
fingerprints' comparison metadata. It does not persist biographies, raw
photos, photo bytes or raw user text. The operator can open a read-only
decision history after a pair leaves the active queue; this makes the result
auditable without pretending that a merge was executed.

## Storage adapter

The core accepts `DuplicateReviewStateAdapter`, so tests and other storage
systems can use their own implementation. The included
`createInMemoryDuplicateReviewStore` is suitable for unit tests only.

`createProfileAuditDuplicateReviewStore` uses the existing
`profile_audit_events` table through the existing database helpers. It adds no
table and no migration. A transaction-scoped advisory lock makes a retry with
the same `(reviewKey, idempotencyKey)` replay the original state. A different
idempotency key records a later explicit decision and becomes the latest state.
If the database is unavailable or the payload cannot be decoded, the adapter
throws `DuplicateReviewStorageError`; it never reports a successful write.

## Operator queue

The admin Trust section now exposes a bounded, read-only scan of the current
catalogue. It ranks possible pairs by normalized field evidence and available
photo fingerprints, shows the top field differences, and hides a pair after an
explicit decision by the operator. The scan is recomputed from current records
on refresh; it does not create a second profile source of truth. A decision is
written to `profile_audit_events` with an idempotency key. `merge` is only a
review decision: the UI explicitly states that no automatic merge is executed.
The operator can also explicitly reject a candidate and inspect the resulting
history. The same pair can therefore never be silently rewritten by a score or
a retry.

## Known limitations

- Fingerprints must be computed by the caller. Existing photo hashing can feed
  this module, but this module does not read files or upload images.
- A perceptual photo match can indicate reuse, not ownership or identity. The
  result always needs a human review and a documented policy.
- Text similarity is language-agnostic normalization plus deterministic token
  and edit similarity. It does not understand aliases, transliteration or
  intent, so missing/ambiguous data lowers confidence.
- A score is not a probability and is not a legal or age-verification claim.
- The queue is intentionally limited to the admin Trust surface. It does not
  publish, hide, merge, or delete profiles, and it does not replace the exact
  import duplicate fence.

## Safe rollout

1. Compute fingerprints in a background/read-only job and sample the review
   queue without changing publication state.
2. Let authorized managers inspect field diffs and photo-distance evidence.
3. Persist `keep`/`reject` decisions and measure false-positive rates.
4. Only after a separately approved policy and migration plan should a future
   workflow consider any manual merge execution. This module itself remains
   non-mutating.
