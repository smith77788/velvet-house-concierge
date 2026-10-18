# Durable paid entitlements

This layer is an isolated authorization core for paid catalogue access. It
supports two canonical scopes:

- `all` — access to every configured city;
- a configured city slug such as `dubai` or `abu-dhabi` — access to that city.

The layer deliberately does not modify `quote-lock`, `club`, payment UI or
`schema.ts`. Its database adapter owns only `paid_entitlements` and
`paid_entitlement_events`; a later payment integration can call the adapter
after a payment provider has reached its own durable, verified state.

## Policy contract

`normalizeScope()` is the single scope boundary. It canonicalizes the
all-city aliases `all`, `all-city`, `all-cities` and `all_cities`, and accepts
only city slugs known to the configured geography. Unknown, empty, wildcard or
ambiguous values are rejected.

`checkEntitlement()` is fail-closed. It returns `allowed: false` when the
database is unavailable, a scope is invalid, a grant has malformed dates, or a
grant is revoked/refunded. A city grant authorizes a multi-city profile when
the profile has that city in `city_slug`, `city_slugs`, `citySlug`, `citySlugs`
or `locations`. All-city access covers every valid assigned city. A profile
with no valid city, or with an invalid city mixed into its assignment, is
denied rather than partially exposed.

The paid term runs until `expiresAt`. The default three-day grace period is
represented by `graceUntil`; access is allowed during grace but the result is
explicitly marked `state: "grace"`. After grace, or immediately for revoked
and refunded records, access is denied. Every check returns an audit-ready
decision, reason, timestamps, requested scope and matched scope.

## Durable lifecycle

`grantEntitlement`, `revokeEntitlement` and `reconcileRefund` require an
idempotency key. The adapter serializes a user/scope transition with a
transaction advisory lock and records the complete mutation result in
`paid_entitlement_events`. Replaying the same key returns the original result
with `audit.replayed: true` and cannot extend, revoke or refund twice.

Renewal adds days after the current live expiry, so an early renewal does not
discard paid time. A refund subtracts only the requested paid days, never
extends access, and floors the result at the evaluation time. A full refund
becomes `refunded`; a partial refund remains active with a shortened expiry.
Unknown refund/revoke targets are recorded as safe no-ops and return
`reason: "not_found"`.

## Integration boundary

1. Verify the payment/refund event in its existing payment owner.
2. Call the matching entitlement mutation with a provider-stable
   idempotency key and payment reference.
3. Treat `ok: false`, `reason: "unavailable"` or `reason: "failed"` as a
   recovery/manual-review condition; never unlock from a client callback.
4. Authorize catalogue/profile access through `checkEntitlementFromDb()` or
   the pure `checkProfileEntitlement()` policy.

No UI or payment flow is wired by this commit, which keeps this slice safe to
land independently and prevents a second source of truth from being silently
introduced into the existing `club_access` implementation.
