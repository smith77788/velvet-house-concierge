# S4 — State-Derived Work Kernel

## Hypothesis

A deterministic action decision derived from case state will produce the same safe
next action for client, manager and bot, while preventing actions whose permission
or prerequisite is absent.

## Baseline and treatment

Baseline is a static state-to-button map that can expose `confirm` whenever a case
is in `payment`, regardless of payment verification or role. Treatment evaluates
state, blockers and role permissions, emits a stable action code/token, owner and
SLA, or returns a safe blocked decision.

## Fixed thresholds

- Zero unsafe actions in negative fixtures.
- 100% action-code parity across three projections.
- Same input yields the same token (idempotency).
- Every blocked decision contains a reason and does not leak hidden fields.

Fixtures are synthetic case states and permission sets. No UI or server function
is imported, so the experiment cannot mutate production behavior.
