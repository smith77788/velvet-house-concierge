# S4 — State-Derived Work Kernel

`src/server/state-derived-work-kernel.ts` is a pure, fail-closed decision
contract for the next safe operational action. It complements the existing M4
`case-actions` recommendation plan; it does not authorize or execute a
mutation.

## Contract

The kernel accepts a server-owned `CaseTruthSnapshot` plus redacted workflow
states for disclosure, quote, service contract and payment. It returns one
primary action carrying:

- stable action code and status;
- reason codes safe for a client projection;
- case version and a short-lived opaque action token;
- owner, SLA hint and required permission;
- expiry derived from the snapshot evaluation time.

The token is only a stale-action correlation handle. An executor must re-read
the case inside its transaction, re-evaluate the kernel, check authorization and
then apply an idempotency key. The kernel itself performs no side effects.

`validateStateWorkAction` is the corresponding preflight guard. It rejects a
stale case version, unknown action, blocked/hidden action, mismatched token or
expired token. It does not replace the transaction-bound re-evaluation.

## Safety rules

- missing/expired quotes never produce `pay`;
- unverified payment never produces `confirm`;
- an open contradiction always produces `review_contradiction` before any
  payment or confirmation action;
- missing, expired or revoked trust/consent blockers route to
  `request_disclosure`;
- planner/availability blockers route to `show_options`, which is simulation
  only and cannot create a hold;
- every surface receives the same action code, status, reason codes and case
  version; only copy is surface-specific;
- terminal cases return hidden `no_action`;
- no raw profile fields, source messages, documents, payment secrets or
  provider identifiers enter the result.

## Integration boundary

This MVP intentionally has no new route or database adapter. Passing a
client-supplied snapshot into the kernel would allow fabricated readiness. The
next integration step must call it only after `case-truth` is built from the
existing access-controlled Request Room read model. Action execution remains
owned by the existing Request Room, quote/payment and disclosure boundaries.
