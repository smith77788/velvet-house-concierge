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
photos, photo bytes or raw user text.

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

## Known limitations

- Fingerprints must be computed by the caller. Existing photo hashing can feed
  this module, but this module does not read files or upload images.
- A perceptual photo match can indicate reuse, not ownership or identity. The
  result always needs a human review and a documented policy.
- Text similarity is language-agnostic normalization plus deterministic token
  and edit similarity. It does not understand aliases, transliteration or
  intent, so missing/ambiguous data lowers confidence.
- A score is not a probability and is not a legal or age-verification claim.
- No existing parser, listings path, profile schema, or UI is changed by this
  vertical.

## Safe rollout

1. Compute fingerprints in a background/read-only job and sample the review
   queue without changing publication state.
2. Let authorized managers inspect field diffs and photo-distance evidence.
3. Persist `keep`/`reject` decisions and measure false-positive rates.
4. Only after a separately approved policy and migration plan should a future
   workflow consider any manual merge execution. This module itself remains
   non-mutating.
