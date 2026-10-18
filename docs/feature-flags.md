# Feature flags and staged rollout

Feature flags are evaluated on the server through `src/server/feature-flags.ts`.
They are not environment variables and must not be used to bypass trust,
payment, consent, or publication checks.

Every flag carries an owner, a human-readable description, an allowlisted
audience, a privacy-safe metric name, an expiry timestamp, and an immediate
kill switch. Missing flags, malformed definitions, expired flags, killed flags,
and audience mismatches fail closed.

Operational rules:

- Use `percentage` audiences only with a stable subject identifier; never hash
  Telegram IDs into analytics payloads.
- Give every rollout an expiry date and remove it after the experiment or
  migration is complete.
- Record the operator and reason for enable/disable/kill actions.
- Keep trust, payment, consent, and publication decisions independent of a
  product-experiment flag.
- If persistence is unavailable, do not silently enable a flag; use the
  deterministic default-off behavior.

## Owner workflow

The owner-only Admin → Flags panel can register a new definition with its
description, owner, metric, expiry and audience. Registration is always
`enabled: false` and `killSwitch: false`; the operator must provide a reason,
and the `register` event is written to the same audit stream as later state
changes. Duplicate keys are rejected instead of being overwritten. This makes
the safe path explicit: register → test/smoke → enable → observe → disable or
kill if needed.
