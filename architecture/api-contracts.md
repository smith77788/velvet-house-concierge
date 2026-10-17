# Gate 3 API contracts

These are proposed contracts for Gate 4. They are not routes and are not wired
into production by this commit.

## Common response envelope

```json
{
  "ok": true,
  "caseVersion": 12,
  "policyVersion": "kernel-1",
  "requestId": "req_opaque",
  "data": {}
}
```

Errors use a stable code, safe human message and retry hint. Raw SQL errors,
provider secrets and source documents never cross the boundary.

## Record a claim — S1

`POST /internal/cases/{caseId}/claims`

Request:

```json
{
  "idempotencyKey": "claim-retry-opaque",
  "key": "availability.window",
  "normalizedValue": "2026-10-20T18:00/2026-10-20T22:00",
  "sourceKind": "manager",
  "sourceRefDigest": "sha256:...",
  "observedAt": "2026-10-17T12:00:00Z"
}
```

Response returns the new claim summary and any open contradiction. It does not
select a winner. `409 CLAIM_CONTRADICTION` is a review signal, not a failed
write; the claim remains preserved exactly once.

`POST /internal/cases/{caseId}/contradictions/{id}/resolve` requires a role,
reason and idempotency key. It returns `403` for an unauthorized resolver and
`409 STALE_CASE` when the manager reviewed an old version.

## Simulate alternatives — S2

`POST /internal/cases/{caseId}/alternatives/simulate`

Request includes `snapshotVersion`, bounded time window, requested constraints
and `maxOptions`. Response contains a frontier of options with proof fields,
freshness and uncertainty. It has no hold ID, payment reference or booking
mutation. `STALE_SNAPSHOT` returns a refresh instruction; it never auto-retries
against a newer snapshot without an explicit caller decision.

## Issue or authorize disclosure — S3

`POST /internal/cases/{caseId}/disclosures`

Request names `claimCode`, `audience`, `purpose`, expiry and an idempotency key.
The issuer checks the claim registry and consent policy. The response contains
only capability metadata and a one-time opaque capability handle.

`POST /internal/disclosures/authorize` checks audience, purpose, expiry,
revocation, case binding and actor. Failures return one of `REVOKED_CLAIM`,
`EXPIRED_CAPABILITY`, `AUDIENCE_MISMATCH`, `PURPOSE_MISMATCH` or
`ISSUER_NOT_TRUSTED`; no source fields are returned on failure.

This contract cannot establish age, identity or consent by itself. Those remain
mandatory policy and operational checks.

## Derive work — S4

`GET /internal/cases/{caseId}/work?surface=mini_app|manager|bot`

The response is a projection of one kernel decision. `surface` affects copy and
allowed detail only; it must not alter the action code or blocker semantics.

`POST /internal/cases/{caseId}/actions/{actionCode}/execute` requires the action
token, case version and idempotency key. The executor re-evaluates the kernel
inside the transaction boundary before side effects. Expected failures:

- `STALE_CASE`: refresh required; no side effect.
- `ACTION_BLOCKED`: a named blocker remains; no side effect.
- `PERMISSION_DENIED`: caller cannot perform the action.
- `IDEMPOTENCY_REPLAY`: return the original safe result.

## Event envelope

```json
{
  "eventId": "evt_opaque",
  "type": "case.contradiction.opened",
  "occurredAt": "2026-10-17T12:00:00Z",
  "caseId": "case_opaque",
  "caseVersion": 13,
  "actorType": "manager",
  "payload": { "contradictionId": "ctr_opaque", "key": "availability.window" }
}
```

Events are audit/notification inputs, not authorization. Consumers must be
idempotent and must re-read current state before acting.
