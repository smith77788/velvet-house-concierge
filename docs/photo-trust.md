# Photo trust read-model

The public catalogue must never run the perceptual-hash comparison. The
comparison is an operational job; guests read the `photo_trust_status`
snapshot instead.

## States

- `clear`: every local photo has a current dHash and no unapproved cross-profile
  match exists.
- `match`: at least one unapproved match is waiting for a manager decision.
- `pending`: a photo was added/replaced, or a manager changed a match decision;
  the next worker sweep has not published a new snapshot yet.
- `unavailable`: the profile has no local evidence (for example, a remote URL)
  and the app must not claim that its photos were checked.

Each snapshot stores a source revision. Public reads recompute a cheap revision
from photo ids, file names, and hashes; a mismatch downgrades the effective
state to `pending` without waiting for the worker. This is the fail-closed
boundary that prevents a stale `clear` badge after a photo change.

## Operations

The existing background photo hasher bootstraps the read-model once and
rebuilds it after new fingerprints. Manager approval of a photo pair
immediately invalidates both profiles, then the worker recomputes their state.
The expensive pair scan remains outside the request path and is safe to retry:
the read-model is an idempotent upsert keyed by `profile_id`.

The public card shows the last successful check date in RU/EN/AR. A check older
than 30 days is visibly de-emphasized. No evidence files, reviewer identity, or
match details are exposed to guests.
