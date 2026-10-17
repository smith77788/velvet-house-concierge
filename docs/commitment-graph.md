# Commitment Graph

`src/server/commitment-graph.ts` is a pure, storage-agnostic binding for
quote-lock integrations. It does not write a Request Room, renew a hold, or
make an availability claim.

## Contract

`buildCommitmentGraphSnapshot()` hashes these stable inputs:

- the Request Room `version`;
- the active commitment's version and commercial conditions;
- the itinerary fingerprint and planner fingerprint;
- the availability hold identity, state, commitment version, leg count,
  expiry, and confirmation time.

Object keys are canonicalized before hashing, so equivalent object ordering
produces the same SHA-256 fingerprint. The graph fingerprint excludes `now`
and the derived status; a retry at the same state therefore remains stable.

`commitmentGraphFromRoom()` is the adapter for the existing Request Room view.
It is connected to that type with a type-only import and derives the itinerary
and planner fingerprints without changing Request Room code.

## Comparing a quote-lock binding

`compareCommitmentGraphs(source, current, now)` returns `safe: true` only when
all graph components still match and the current hold is not expired or
inactive. Otherwise it returns `status: "stale"` and a typed, deduplicated
`staleReasons` array:

- `room_version_changed`, `commitment_changed`, `itinerary_changed`, and
  `planner_changed` identify the changed graph component;
- `availability_hold_missing` is returned when a previously captured hold is
  absent; `availability_hold_changed` covers a new hold or another hold-field
  change;
- `availability_hold_expiry_changed` and
  `availability_hold_state_changed` identify precise hold mutations;
- `availability_hold_expired` covers a past expiry (including an explicit
  `expired` state), while `availability_hold_inactive` covers a released hold;
- `availability_hold_invalid` fails closed when an active hold has no valid
  expiry.

An absent hold is normalized identically from `null` and `undefined`. This
keeps older rooms backward-compatible: two graphs with no hold compare safe,
while a source graph that had a hold cannot silently pass after the hold is
removed.

The comparison is read-only. A stale result means the caller must re-read the
room and re-evaluate the quote-lock before any commercial side effect.
