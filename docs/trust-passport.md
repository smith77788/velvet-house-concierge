# Trust Passport (bounded MVP)

Trust Passport is a read-only, server-generated summary of checks already
recorded by the trust, compliance, video and photo-hash workflows. It is a
review signal, not a promise that a person is safe, available, genuine in all
respects, or will behave in a particular way.

## Contract

`getTrustPassport(profileId)` returns `trust-passport-v1` with:

- an overall status: `verified`, `partial`, `pending`, `expired`, `revoked` or
  `unverified`;
- one safe check record for relationship, adult status, publication consent,
  video review and photo uniqueness;
- `checkedAt` and `expiresAt` where the source workflow has those dates;
- a coarse `reviewerRole` (`trust_team`, `moderator` or `system`), never a
  Telegram id, name or document identifier;
- allowlisted reason codes only.

The response never contains identity documents, document type, reviewer IDs,
video/photo file IDs, biometric data, free-form moderation notes or raw
consent evidence.

## Fail-closed rules

- A check is `confirmed` only when its source status is approved, its check
  date is valid and its expiry (when present) has not passed.
- An expired check is `expired`, never `confirmed`.
- Withdrawn consent and a detected cross-profile photo match are `revoked`.
- Pending or re-verification states stay `pending`.
- Missing or unusable evidence is `unavailable`.
- The overall passport is `verified` only when every check is confirmed. A
  mixture of confirmed and unavailable/expired checks is `partial`; a revoked
  check takes precedence over the overall status.

This MVP deliberately does not add a database table or migration. It reads
the existing sources and keeps the aggregation pure-testable. Age and consent
currently have no stored expiry in their source table, so their `expiresAt`
is `null`; operators should not describe those records as permanently valid.
Video freshness is derived from the existing 30-day policy, and relationship
freshness uses its existing `validUntil` value.

## Operational use

The public server boundary is `trustPassport` in
`src/lib/trust-passport.server.ts`. The client should display the overall
status together with the individual check dates and the disclaimer. A badge
must be removable or downgraded as soon as the source workflow reports
revocation, re-verification or expiry.
