# Gate 3 threat model

Scope: S1–S4 contracts and their proposed adapters. This is a design review,
not a penetration test or legal review.

| Threat | Impact | Control | Residual / evidence needed |
| --- | --- | --- | --- |
| A stale client confirms after availability changes | unsafe booking or payment | case version, transactional re-evaluation, `STALE_CASE` | concurrency integration test |
| Manager silently overwrites a conflicting claim | loss of provenance and unsafe decision | append-only claims, explicit resolution reason, audit actor | retention and supervisor review policy |
| Capability is replayed by another audience | disclosure | case/audience/purpose binding, expiry and revocation at authorization | token storage and revocation latency test |
| Raw source document leaks into a projection | privacy harm | source digests, allowlisted summaries, role-specific serializers | payload redaction test with fixtures |
| Frontier is mistaken for a reservation | double booking or false promise | read-only API, `writesPerformed:false`, explicit simulation state | end-to-end assertion that no hold/payment row changes |
| Action token is replayed | duplicate payment/message/mutation | idempotency key, single-use or version-bound token | retry matrix and crash recovery test |
| Bot and Mini App show different safety action | user confusion or bypass | one kernel result and projection parity contract | channel parity suite |
| Compromised/incorrect issuer creates a trusted claim | false assurance | issuer allowlist, claim vocabulary, audit, manual review | key/issuer rotation drill and policy sign-off |
| Denial-of-service through unbounded simulations | resource exhaustion | max options, bounded horizon, query budget, timeout | load test at agreed limits |
| Sensitive identifiers enter logs/analytics | privacy harm | opaque IDs, redaction, event allowlist, log review | automated forbidden-field scan |
| Revocation is delayed by caches | stale trust signal | authorization-time revocation check, short cache TTL, fail closed | measured revocation propagation SLA |
| Operator override bypasses evidence | unsafe action | explicit override permission, reason, audit and expiry | red-team test with least-privilege roles |

## Access matrix (initial)

| Capability | Guest | Profile owner | Manager | Owner/admin | System worker |
| --- | ---: | ---: | ---: | ---: | ---: |
| Read own case summary | own | own | assigned cases | scoped all | scoped |
| Read raw source | no | own submitted source where lawful | minimum necessary | audited exceptional | no |
| Open contradiction | no | no | yes | yes | detect only |
| Resolve contradiction | no | no | policy-scoped | yes | no |
| Simulate alternatives | own request | own request | assigned cases | scoped all | no |
| Issue disclosure | no | consent action only | policy-scoped | yes | no |
| Execute payment/confirm | explicit flow | no | policy-scoped | yes | no |

Every row needs a concrete auth test before implementation is accepted. The
matrix is intentionally conservative and does not grant system workers human
authority.

## Privacy and safety boundaries

- No feature infers sensitive eligibility from photos, language, behavior or
  demographic proxies.
- No disclosure proves legal age, identity or consent without the separately
  approved verification process.
- Analytics receive event categories and aggregate identifiers only.
- Retention, deletion and subject-access behavior must be defined before any
  persistent S1/S3 storage is enabled.
