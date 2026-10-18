# Private Request Room + Commitment Ledger

Private Request Room is an opt-in vertical slice around the existing `leads` contract. It does not invent inventory, availability or pricing. The room stores the request snapshot, links it to one lead, and exposes a versioned commitment ledger. An optional timezone-aware multi-city itinerary is part of that snapshot and is re-planned on every read.

## Flow

`received → clarification → matching → availability → quote → payment → confirmed → completed/cancelled`

Only the server may advance state. Clients may cancel their own room. Managers need the `leads` permission. Every state change requires an optimistic `expectedVersion` and an idempotency key. Reusing a key with a different payload is rejected.

The existing lead remains the operational fallback: a manager notification is queued through `notifyAdminsQueued`, and lead status is updated through `changeLeadStatus`. The room itself is opened from the Telegram Web App button when `WEBAPP_URL` is configured. An itinerary update uses the same room version and idempotency rules, and updates the lead's summary city/date atomically with the room snapshot.

## Commitment ledger

Managers add immutable versions of conditions. A new version supersedes the previous one and stores a server-generated field diff. A quote requires manager-confirmed availability. For multi-city rooms, the commitment also stores the itinerary fingerprint it was reviewed against; editing the route makes the old commitment stale until new conditions are recorded. A valid multi-city route still requires an explicit manager concierge acknowledgement before quote/payment.

Before a multi-city room can enter `quote`, the manager creates a durable room hold. The room orchestrator creates one atomic `availability_integrity_reservations` hold per itinerary leg, using an opaque `profile:<id>:city:<slug>` resource key. Known busy calendar days reject the operation; no free slot is inferred from missing calendar data. The group records the exact commitment version, itinerary fingerprint, leg snapshots, idempotency key and expiry. A second explicit manager action confirms every live leg reservation. Quote/payment/confirmation fail closed unless the group is `confirmed`, all underlying reservations are live, and the commitment version and itinerary fingerprint still match. Changing the itinerary, superseding terms, leaving the availability stage, cancelling or completing releases the group. Partial preparation/confirmation remains non-commercial and can be resumed with the same idempotency key.

A payment transition requires an explicit amount, currency and unexpired validity. Confirmation is fail-closed until a manager records a payment reference and verification timestamp; this slice does not fabricate a Telegram invoice or reinterpret catalogue access payments as booking payments.

## Privacy and rollout

Room responses never expose Telegram IDs, contacts or manager IDs. Analytics stores only room event, state, city and latency. `REQUEST_ROOM_ENABLED=1` enables the slice in production; the default is off in production and on outside production. Rollback is the server-side flag, followed by hiding the Web App button; existing leads remain usable.

## Operational checks

- Run `pnpm typecheck` and the targeted request-room unit/DB tests.
- Verify `REQUEST_ROOM_ENABLED=1`, `WEBAPP_URL`, `DATABASE_URL`, `BOT_TOKEN` and an admin with `leads` permission.
- Exercise duplicate create, stale version, stale quote, client IDOR and concurrent manager updates.
- Exercise a transfer-buffer conflict, rescue itinerary update, duplicate itinerary update, missing concierge acknowledgement and stale commitment after a route edit.
- Exercise multi-city hold creation and replay, manager-only hold/confirm/release, one known-busy leg, concurrent hold attempts, expiry, and a route/terms edit after a hold. Confirm that quote is rejected until every leg is explicitly confirmed.
- Monitor `request_room_analytics` for `state_changed` latency and check that the existing lead card still appears if the room notification is retried.
- Do not enable payment confirmation until the operational manager process records an auditable payment reference.
