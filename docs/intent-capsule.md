# Intent Capsule

Intent Capsule is the first client/operations bridge from Project Genesis. It
turns a guest's current request into a short-lived, structured object that can
be handed from Mini App to bot to manager without copying a conversation.

## Safety contract

- The capsule contains only allow-listed search intent: city, date window,
  language, duration and locale.
- It is bounded by a maximum 24-hour TTL; each field can expire sooner and can
  never outlive the capsule.
- Every field records source (`user`, `concierge` or `manager`), confidence,
  visibility and capture time.
- `private` fields are visible only to the owner. `manager` fields are not
  exposed to system/search projections. `shared` fields are the only fields
  that a system consumer may use.
- A stale revision or duplicate field kind fails closed. Updates are immutable
  revisions, not in-place edits.
- Revocation preserves an audit-safe history marker but removes the field from
  all active projections.

The core never stores raw chat text, contact details, payment data, identity
documents or profile content. Confidence is a routing signal, not a claim about
a person and not an authorization decision.

## Current vertical slice

`src/server/intent-capsule.ts` is storage-agnostic pure domain logic. It is
deliberately not wired into the parser, smart-search or Request Room yet: the
next integration step must add a consent-aware durable adapter and explicit
server-function boundaries for owner and manager actors. That separation keeps
the first experiment reversible and prevents a new memory store from becoming
a second source of truth.

The current projections expose:

- owner: all live fields;
- manager: `manager` and `shared` fields;
- system/search: `shared` fields only.

Fields from the concierge or fields with confidence below `0.8` are marked
`needsConfirmation`; they may be shown as a draft but must not silently become
booking conditions.

## Experiment and rollout

1. Measure baseline repeated questions per request and time to first correct
   filter before wiring a client flow.
2. Persist only the structured capsule after explicit user consent, with a
   bounded TTL and a delete/revoke action.
3. Expose the manager projection as a read-only handoff first.
4. Require explicit confirmation before copying any field into a Request Room
   snapshot or availability/quote condition.
5. Roll back by disabling the projection; existing requests remain unchanged.

Success metrics are repeated questions per request, time to first correct
   match, stale-field rate and confirmation correction rate. A privacy or
   consent violation is an automatic stop condition.
