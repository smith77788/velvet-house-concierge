# Trust Passport (production vertical slice)

Trust Passport is a read-only, server-generated summary of checks already
recorded by the trust, compliance, video and photo-hash workflows. It is a
review signal, not a promise that a person is safe, available, genuine in all
respects, or will behave in a particular way.

## Contract

`getTrustPassport(profileId)` returns `trust-passport-v1` with:

- an overall status: `verified`, `partial`, `pending`, `expired`, `revoked` or
  `unverified`;
- a deterministic `revision` hash for the observed evidence snapshot;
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
- Explicitly withdrawn consent and a detected cross-profile photo match are
  `revoked`.
- A rejected or failed check without an explicit withdrawal is `unavailable`;
  rejection is not silently upgraded into a revocation.
- Pending or re-verification states stay `pending`.
- Missing or unusable evidence is `unavailable`.
- The overall passport is `verified` only when every check is confirmed. A
  mixture of confirmed and unavailable/expired checks is `partial`; a revoked
  check takes precedence over the overall status.

Age and consent use an explicit 180-day freshness policy because their source
table stores the check timestamp but not an expiry. Video freshness is derived
from the existing 30-day policy, and relationship freshness uses its existing
`validUntil` value. The policy is exported as
`TRUST_PASSPORT_EXPIRY_DAYS`; every derived expiry is returned in the contract.

Absence is not revocation. A missing compliance row, a missing consent date or
an unavailable source produces `unavailable` with no reviewer role. `revoked`
is reserved for an explicit withdrawal or detected photo match. This
distinction prevents a transient/legacy data gap from being presented as a
moderation decision.

The read path writes a minimal access event to `trust_passport_audit`: profile
ID, `profile`/`admin` scope, optional internal actor ID, result status,
revision and timestamp. Events are retained for 90 days and pruned in the
same transaction as a new write. It does not store documents, file IDs,
reviewer names, biometric data or free-form evidence. Audit failure is
fail-open for reads and logged for operators, so a missing audit table cannot
make the profile page unavailable.

The public boundary first checks `status = 'published' AND NOT private`; a
draft, closed profile or unknown UUID returns no passport. The admin boundary
requires the existing moderation permission and may read the same safe
contract for review.

## Operational use

The public server boundary is `trustPassport` and the moderation boundary is
`adminTrustPassport` in `src/lib/trust-passport.server.ts`. Both return the
same document-free contract; the admin boundary additionally records the
admin access scope and requires the existing moderation permission. `revision`
is a source snapshot marker, not a proof or a user-facing identity claim.

The profile card has explicit loading and read-error states and renders
partial, pending, expired, revoked and unverified states without falling back
to a stale verified badge. The admin trust queue reads the same contract and
shows only safe status/date information. The browser revalidates on mount and
focus and must not render stale data as a fresh verified badge. A badge must be
removable or downgraded as soon as the source workflow reports revocation,
re-verification or expiry.
